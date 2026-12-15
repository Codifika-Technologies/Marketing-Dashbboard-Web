import { validEmail } from './email';
import { randomUUID, randomBytes, createHmac, timingSafeEqual } from 'node:crypto';
import { businessDatabase, owned, audit, fingerprint } from './business';
import { environment, advisors } from './auth';
import { resolveAccount, type AccessUser } from './account-access';
import { authDatabase } from './storage';
import type { Actor } from './auth';
import { HttpError } from './security';
import {
  deliveryConfiguration,
  senderReady,
  sendCampaignEmail,
  DeliveryUncertainError,
} from './email-delivery';
import { selectAttachments, campaignAttachments, deliveryAttachments } from './attachments';
import { cleanEmailHtml, emailContentIds, emailText, validContentId } from './email-content';
import { personalize, missingPersonalization, type RecipientProfile } from './personalization';
import {
  deliveryBudget,
  deliveryPolicy,
  nextDeliveryDelay,
  reserveDelivery,
  finishDelivery,
  suppressEmail,
} from './delivery-budget';
type InlineReference = { id: string; cid: string };
function campaignContent(id: string) {
  const row = businessDatabase()
    .prepare('SELECT html,inline_images FROM marketing_campaign_content WHERE campaign_id=?')
    .get(id) as { html: string; inline_images: string } | undefined;
  return {
    html: row ? cleanEmailHtml(row.html) : '',
    images: row ? (JSON.parse(row.inline_images) as InlineReference[]) : [],
  };
}
export function importContacts(actor: Actor, input: Record<string, unknown>) {
  const raw = input.contacts ?? input.emails;
  if (!Array.isArray(raw) || raw.length > 1000 || !raw.length)
    throw new HttpError(400, 'Selecciona entre 1 y 1,000 correos.');
  const profiles = raw.map((value) => {
    if (input.contacts !== undefined && (!value || typeof value !== 'object'))
      throw new HttpError(400, 'Revisa los datos de contacto.');
    const profile = input.contacts === undefined ? { email: value } : value;
    const email = String(profile.email || '')
      .trim()
      .toLowerCase();
    const name = String(profile.name || '').trim(),
      company = String(profile.company || '').trim();
    if (name.length > 100 || company.length > 120 || /[\x00-\x1f\x7f]/.test(name + company))
      throw new HttpError(400, 'Revisa nombre y empresa de los contactos.');
    return { email, name, company };
  });
  const emails = [...new Set(profiles.map((profile) => profile.email))];
  if (emails.some((email) => email.length > 254 || !validEmail(email)))
    throw new HttpError(400, 'Revisa los correos de la lista.');
  const source = String(input.source || '').trim();
  const consent = input.consent === true;
  if (consent && (source.length < 10 || source.length > 500))
    throw new HttpError(400, 'Describe el origen de la autorización de contacto.');
  const now = new Date().toISOString();
  const db = businessDatabase();
  db.exec('BEGIN IMMEDIATE');
  try {
    const statement = db.prepare(
      `INSERT INTO marketing_contacts VALUES(?,?,?,?,?,?) ON CONFLICT(owner_id,email) DO UPDATE SET consent_source=CASE WHEN excluded.consent_at IS NOT NULL THEN excluded.consent_source ELSE marketing_contacts.consent_source END,consent_at=COALESCE(excluded.consent_at,marketing_contacts.consent_at)`,
    );
    for (const email of emails) {
      statement.run(
        randomUUID(),
        actor.userId,
        email,
        consent ? source : '',
        consent ? now : null,
        now,
      );
      if (input.contacts !== undefined) {
        const profile = profiles.find((item) => item.email === email)!;
        const contact = db
          .prepare('SELECT id FROM marketing_contacts WHERE owner_id=? AND email=?')
          .get(actor.userId, email) as { id: string };
        db.prepare(
          'INSERT INTO marketing_contact_profiles VALUES(?,?,?) ON CONFLICT(contact_id) DO UPDATE SET name=excluded.name,company=excluded.company',
        ).run(contact.id, profile.name, profile.company);
      }
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  audit(actor, 'contacts.imported', String(emails.length));
  return { count: emails.length };
}
export function createCampaign(actor: Actor, input: Record<string, unknown>) {
  let html = '';
  try {
    if (input.html !== undefined && typeof input.html !== 'string')
      throw new Error('Revisa el contenido del mensaje.');
    html = input.html ? cleanEmailHtml(String(input.html)) : '';
  } catch (error) {
    throw new HttpError(400, (error as Error).message);
  }
  const name = String(input.name || '').trim(),
    subject = String(input.subject || '').trim(),
    body = html ? emailText(html) : String(input.body || '').trim();
  if (
    name.length < 3 ||
    name.length > 100 ||
    subject.length < 3 ||
    subject.length > 160 ||
    /[\r\n]/.test(subject) ||
    body.length < 20 ||
    body.length > 20000
  )
    throw new HttpError(400, 'Revisa nombre, asunto y mensaje.');
  const id = randomUUID();
  let audience: string[] | undefined;
  if (input.contactIds !== undefined) {
    if (
      !Array.isArray(input.contactIds) ||
      input.contactIds.length > 500 ||
      input.contactIds.some((value) => typeof value !== 'string' || value.length > 100)
    )
      throw new HttpError(400, 'Revisa los destinatarios del borrador.');
    audience = [...new Set(input.contactIds as string[])];
    if (audience.some((contactId) => !owned(actor, 'marketing_contacts', contactId)))
      throw new HttpError(404, 'Contacto no encontrado.');
  }
  const normalIds = input.attachmentIds === undefined ? [] : input.attachmentIds;
  if (!Array.isArray(normalIds)) throw new HttpError(400, 'Revisa los adjuntos.');
  const images = input.inlineImages === undefined ? [] : input.inlineImages;
  if (
    !Array.isArray(images) ||
    images.length > 5 ||
    images.some(
      (image) =>
        !image ||
        typeof image !== 'object' ||
        typeof image.id !== 'string' ||
        typeof image.cid !== 'string' ||
        !validContentId(image.cid),
    )
  )
    throw new HttpError(400, 'Revisa las imágenes del mensaje.');
  const inline = images as InlineReference[];
  const referenced = emailContentIds(html);
  if (
    new Set(inline.map((image) => image.cid)).size !== inline.length ||
    referenced.length !== inline.length ||
    inline.some((image) => !referenced.includes(image.cid))
  )
    throw new HttpError(400, 'Incluye todas las imágenes utilizadas en el mensaje.');
  const attachments = selectAttachments(actor, [...normalIds, ...inline.map((image) => image.id)]);
  if (
    inline.some((image) => {
      const file = attachments.find((file) => file.id === image.id)!;
      const mime: Record<string, string> = {
        png: 'image/png',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        webp: 'image/webp',
      };
      return mime[image.cid.split('.').pop()?.toLowerCase() || ''] !== file.mime;
    })
  )
    throw new HttpError(400, 'Las imágenes incrustadas deben ser JPG, PNG o WebP válidos.');
  const db = businessDatabase();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('INSERT INTO marketing_campaigns VALUES(?,?,?,?,?,?,?)').run(
      id,
      actor.userId,
      name,
      subject,
      body,
      'draft',
      new Date().toISOString(),
    );
    for (const [position, file] of attachments.entries())
      db.prepare('INSERT INTO marketing_campaign_attachments VALUES(?,?,?)').run(
        id,
        file.id,
        position,
      );
    if (html)
      db.prepare('INSERT INTO marketing_campaign_content VALUES(?,?,?)').run(
        id,
        html,
        JSON.stringify(inline),
      );
    if (audience !== undefined)
      db.prepare('INSERT INTO marketing_campaign_audience VALUES(?,?)').run(
        id,
        JSON.stringify(audience),
      );
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  audit(actor, 'campaign.created', id);
  return { id };
}
type Campaign = { id: string; owner_id: string; subject: string; body: string; status: string };
export function previewCampaign(actor: Actor, id: string, selection?: unknown) {
  const row = owned(actor, 'marketing_campaigns', id) as Campaign | undefined;
  if (!row) throw new HttpError(404, 'Campaña no encontrada.');
  if (selection === undefined) {
    const stored = businessDatabase()
      .prepare('SELECT contact_ids FROM marketing_campaign_audience WHERE campaign_id=?')
      .get(id) as { contact_ids: string } | undefined;
    if (stored) selection = JSON.parse(stored.contact_ids);
  }
  let contactIds: string[] | undefined;
  if (selection !== undefined) {
    if (
      !Array.isArray(selection) ||
      selection.length > 500 ||
      selection.some((id) => typeof id !== 'string' || id.length > 100)
    )
      throw new HttpError(400, 'Selecciona hasta 500 contactos propios por campaña.');
    contactIds = [...new Set(selection as string[])];
  }
  const selected =
    contactIds === undefined
      ? ''
      : contactIds.length
        ? `AND c.id IN (${contactIds.map(() => '?').join(',')})`
        : 'AND 0=1';
  // Once queued, show the reviewed recipient snapshot rather than today's contact list.
  const contacts = (row.status !== 'draft'
    ? businessDatabase()
        .prepare(
          `SELECT r.contact_id AS id,r.email,COALESCE(p.name,'') AS name,COALESCE(p.company,'') AS company
           FROM marketing_recipients r LEFT JOIN marketing_recipient_profiles p ON p.recipient_id=r.id
           WHERE r.campaign_id=? ORDER BY r.email LIMIT 501`,
        )
        .all(id)
    : businessDatabase()
        .prepare(
          `SELECT c.id,c.email,COALESCE(p.name,'') AS name,COALESCE(p.company,'') AS company FROM marketing_contacts c LEFT JOIN marketing_contact_profiles p ON p.contact_id=c.id WHERE c.owner_id=? AND c.consent_at IS NOT NULL AND c.email NOT IN(SELECT email FROM marketing_suppressions) ${selected} ORDER BY c.email LIMIT 501`,
        )
        .all(row.owner_id, ...(contactIds || []))) as unknown as ({
    id: string;
  } & RecipientProfile)[];
  if (contacts.length > 500)
    throw new HttpError(
      400,
      'Divide la lista: cada campaña admite hasta 500 contactos autorizados.',
    );
  const attachments = campaignAttachments(id, actor.userId);
  const content = campaignContent(id);
  const revision = fingerprint(JSON.stringify({ campaign: row, contacts, attachments, content }));
  return {
    campaign: { ...row, html: content.html },
    recipients: contacts,
    incomplete: contacts
      .filter(
        (contact) =>
          missingPersonalization(row.subject + '\n' + row.body, contact).length > 0 ||
          personalize(row.subject, contact).length > 160,
      )
      .map((contact) => contact.id),
    attachments: attachments.filter(
      (file) => !content.images.some((image) => image.id === file.id),
    ),
    inlineImages: content.images.map((image) => ({
      ...attachments.find((file) => file.id === image.id)!,
      cid: image.cid,
    })),
    revision,
    budget: deliveryBudget(actor.userId),
    ready: senderReady(actor) && environment().origin.startsWith('https://') && !!deliveryPolicy(),
  };
}
export function enqueueCampaign(actor: Actor, input: Record<string, unknown>) {
  const id = String(input.id || '');
  const preview = previewCampaign(actor, id, input.contactIds);
  if (!preview.ready)
    throw new HttpError(
      503,
      'Configura y habilita el envío, el remitente autorizado y el dominio HTTPS.',
    );
  if (preview.budget.reason === 'review')
    throw new HttpError(409, 'El envío está detenido para revisar rebotes o quejas.');
  if (preview.campaign.status !== 'draft') throw new HttpError(409, 'Esta campaña ya se procesó.');
  if (!preview.recipients.length)
    throw new HttpError(400, 'No hay contactos con autorización de contacto y sin baja.');
  if (preview.incomplete.length)
    throw new HttpError(
      400,
      'Completa nombre y empresa de los destinatarios y revisa los asuntos personalizados.',
    );
  if (
    input.revision !== preview.revision ||
    input.publish !== true ||
    input.recipientCount !== preview.recipients.length
  )
    throw new HttpError(409, 'Revisa la vista previa actual y pulsa Publicar y enviar campaña.');
  const db = businessDatabase();
  db.exec('BEGIN IMMEDIATE');
  try {
    const state = db
      .prepare(`UPDATE marketing_campaigns SET status='queued' WHERE id=? AND status='draft'`)
      .run(id);
    if (!state.changes) throw new HttpError(409, 'La campaña ya fue puesta en cola.');
    const insert = db.prepare(
      'INSERT INTO marketing_recipients(id,campaign_id,contact_id,email,token_hash,token) VALUES(?,?,?,?,?,?)',
    );
    for (const contact of preview.recipients) {
      const token = randomBytes(32).toString('base64url');
      const recipientId = randomUUID();
      insert.run(recipientId, id, contact.id, contact.email, fingerprint(token), token);
      db.prepare('INSERT INTO marketing_recipient_profiles VALUES(?,?,?)').run(
        recipientId,
        contact.name,
        contact.company,
      );
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  audit(actor, 'campaign.queued', id);
  return { count: preview.recipients.length };
}
export function controlCampaign(actor: Actor, input: Record<string, unknown>) {
  const { id, control } = input;
  if (
    typeof id !== 'string' ||
    !id ||
    id.length > 100 ||
    typeof control !== 'string' ||
    !['pause', 'resume'].includes(control)
  )
    throw new HttpError(400, 'Selecciona una campaña y una acción válida.');
  const db = businessDatabase();
  db.exec('BEGIN IMMEDIATE');
  try {
    const campaign = owned(actor, 'marketing_campaigns', id) as Campaign | undefined;
    if (!campaign) throw new HttpError(404, 'Campaña no encontrada.');
    if (
      db.prepare('SELECT campaign_id FROM marketing_campaign_archives WHERE campaign_id=?').get(id)
    )
      throw new HttpError(409, 'Restaura la campaña archivada antes de cambiar sus envíos.');
    let status: string;
    if (control === 'pause') {
      if (!['queued', 'sending', 'paused'].includes(campaign.status))
        throw new HttpError(409, 'Solo puedes pausar una campaña en cola o en proceso.');
      status = 'paused';
    } else {
      if (campaign.status !== 'paused')
        throw new HttpError(409, 'Solo puedes continuar una campaña pausada.');
      const issues = db
        .prepare(
          `SELECT COALESCE(SUM(status='processing'),0) AS processing,
           COALESCE(SUM(status IN ('failed','unknown')),0) AS incidents,
           COALESCE(SUM(status='pending'),0) AS pending
           FROM marketing_recipients WHERE campaign_id=?`,
        )
        .get(id) as { processing: number; incidents: number; pending: number };
      if (issues.processing)
        throw new HttpError(409, 'Hay un correo todavía en proceso. Espera antes de continuar.');
      if (issues.incidents)
        throw new HttpError(409, 'Esta campaña necesita revisión; no se repetirán envíos.');
      if (!senderReady(actor) || !environment().origin.startsWith('https://') || !deliveryPolicy())
        throw new HttpError(503, 'El envío todavía no está habilitado para tu cuenta.');
      if (deliveryBudget(actor.userId).reason === 'review')
        throw new HttpError(409, 'El envío está detenido para revisar rebotes o quejas.');
      status = issues.pending ? 'queued' : 'completed';
    }
    if (campaign.status !== status) {
      db.prepare('UPDATE marketing_campaigns SET status=? WHERE id=? AND owner_id=?').run(
        status,
        id,
        actor.userId,
      );
      audit(actor, control === 'pause' ? 'campaign.paused' : 'campaign.resumed', id);
    }
    db.exec('COMMIT');
    return { status };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
export function unsubscribe(token: string) {
  if (!/^[a-zA-Z0-9_-]{43}$/.test(token)) return false;
  const db = businessDatabase();
  const recipient = db
    .prepare('SELECT email FROM marketing_recipients WHERE token_hash=?')
    .get(fingerprint(token)) as { email: string } | undefined;
  if (!recipient) return false;
  db.exec('BEGIN IMMEDIATE');
  try {
    suppressEmail(recipient.email, 'unsubscribe');
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return true;
}
export async function processCampaignBatch(maximum = 10) {
  if (
    !deliveryConfiguration().enabled ||
    !environment().origin.startsWith('https://') ||
    !deliveryPolicy()
  )
    return { processed: 0, configured: false };
  const db = businessDatabase();
  db.exec(
    'CREATE TABLE IF NOT EXISTS marketing_worker_lease(id INTEGER PRIMARY KEY CHECK(id=1),owner TEXT NOT NULL,expires_at INTEGER NOT NULL)',
  );
  const owner = randomUUID();
  const now = Date.now();
  const lease = db
    .prepare(
      'INSERT INTO marketing_worker_lease VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET owner=excluded.owner,expires_at=excluded.expires_at WHERE marketing_worker_lease.expires_at<?',
    )
    .run(owner, now + 180000, now);
  if (!lease.changes) return { processed: 0, configured: true };
  try {
    // A crash after claiming a message requires operator review; never resend it automatically.
    db.prepare(
      `UPDATE marketing_campaigns SET status='needs_review' WHERE status IN ('queued','sending','paused') AND id IN (SELECT campaign_id FROM marketing_recipients WHERE status='processing')`,
    ).run();
    db.prepare(
      `UPDATE marketing_campaigns SET status='completed' WHERE status IN ('queued','sending') AND NOT EXISTS (SELECT 1 FROM marketing_recipients r WHERE r.campaign_id=marketing_campaigns.id AND r.status IN ('pending','processing','failed','unknown'))`,
    ).run();
    let processed = 0;
    const excludedOwners: string[] = [];
    for (let i = 0; i < Math.min(10, maximum); i++) {
      const item = db
        .prepare(
          `SELECT r.id,r.email,r.token,r.contact_id,c.id AS campaignId,c.owner_id,c.subject,c.body FROM marketing_recipients r JOIN marketing_campaigns c ON c.id=r.campaign_id WHERE r.status='pending' AND c.status IN ('queued','sending') ${excludedOwners.length ? `AND c.owner_id NOT IN (${excludedOwners.map(() => '?').join(',')})` : ''} ORDER BY c.created_at,r.id LIMIT 1`,
        )
        .get(...excludedOwners) as
        | {
            id: string;
            email: string;
            token: string;
            contact_id: string;
            campaignId: string;
            owner_id: string;
            subject: string;
            body: string;
          }
        | undefined;
      if (!item) break;
      const budget = deliveryBudget(item.owner_id);
      if (budget.reason === 'advisor') {
        excludedOwners.push(item.owner_id);
        continue;
      }
      if (budget.reason) break;
      const user = authDatabase()
        .prepare('SELECT id,email,name,emailVerified FROM user WHERE id=?')
        .get(item.owner_id) as AccessUser | undefined;
      if (!user || !resolveAccount(user, advisors())) {
        db.prepare(`UPDATE marketing_campaigns SET status='paused' WHERE id=?`).run(
          item.campaignId,
        );
        continue;
      }
      const eligible = db
        .prepare(
          'SELECT id FROM marketing_contacts WHERE id=? AND consent_at IS NOT NULL AND email NOT IN (SELECT email FROM marketing_suppressions)',
        )
        .get(item.contact_id);
      if (!eligible) {
        db.prepare(`UPDATE marketing_recipients SET status='suppressed' WHERE id=?`).run(item.id);
        db.prepare(
          `UPDATE marketing_campaigns SET status='completed' WHERE id=? AND NOT EXISTS (SELECT 1 FROM marketing_recipients WHERE campaign_id=? AND status IN ('pending','processing','failed','unknown'))`,
        ).run(item.campaignId, item.campaignId);
        continue;
      }
      const claim = db
        .prepare(
          `UPDATE marketing_recipients SET status='processing' WHERE id=? AND status='pending'
           AND EXISTS(SELECT 1 FROM marketing_campaigns c WHERE c.id=marketing_recipients.campaign_id AND c.status IN ('queued','sending'))`,
        )
        .run(item.id);
      if (!claim.changes) continue;
      db.prepare(
        `UPDATE marketing_campaigns SET status='sending' WHERE id=? AND status IN ('queued','sending')`,
      ).run(item.campaignId);
      const url = new URL(`/baja?token=${encodeURIComponent(item.token)}`, environment().origin)
        .href;
      let providerAccepted = false;
      try {
        const content = campaignContent(item.campaignId);
        const files = await deliveryAttachments(item.campaignId, item.owner_id);
        const profile = db
          .prepare('SELECT name,company FROM marketing_recipient_profiles WHERE recipient_id=?')
          .get(item.id) as { name: string; company: string } | undefined;
        const recipient = {
          email: item.email,
          name: profile?.name || '',
          company: profile?.company || '',
        };
        if (missingPersonalization(item.subject + '\n' + item.body, recipient).length)
          throw new Error('Incomplete personalization');
        const delay = nextDeliveryDelay();
        if (delay > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(delay, 1000)));
        // Recheck after async file reads/rate pacing: a queued address may have opted out.
        const suppressed = db
          .prepare('SELECT email FROM marketing_suppressions WHERE email=?')
          .get(item.email);
        const consent = db
          .prepare('SELECT id FROM marketing_contacts WHERE id=? AND consent_at IS NOT NULL')
          .get(item.contact_id);
        const activeUser = authDatabase()
          .prepare('SELECT id,email,name,emailVerified FROM user WHERE id=?')
          .get(item.owner_id) as AccessUser | undefined;
        const currentLease = db
          .prepare('SELECT owner,expires_at FROM marketing_worker_lease WHERE id=1')
          .get() as { owner: string; expires_at: number } | undefined;
        const currentCampaign = db
          .prepare('SELECT status FROM marketing_campaigns WHERE id=?')
          .get(item.campaignId) as { status: string } | undefined;
        if (!currentCampaign || !['queued', 'sending'].includes(currentCampaign.status)) {
          db.prepare(
            "UPDATE marketing_recipients SET status='pending' WHERE id=? AND status='processing'",
          ).run(item.id);
          continue;
        }
        if (suppressed || !consent) {
          db.prepare("UPDATE marketing_recipients SET status='suppressed',token='' WHERE id=?").run(
            item.id,
          );
          continue;
        }
        if (!activeUser || !resolveAccount(activeUser, advisors())) {
          db.prepare("UPDATE marketing_recipients SET status='pending' WHERE id=?").run(item.id);
          db.prepare("UPDATE marketing_campaigns SET status='paused' WHERE id=?").run(
            item.campaignId,
          );
          continue;
        }
        if (
          !deliveryConfiguration().enabled ||
          !currentLease ||
          currentLease.owner !== owner ||
          currentLease.expires_at <= Date.now()
        ) {
          db.prepare("UPDATE marketing_recipients SET status='pending' WHERE id=?").run(item.id);
          break;
        }
        const blocked = reserveDelivery(item.id, item.owner_id);
        if (blocked) {
          if (blocked === 'duplicate') {
            db.prepare("UPDATE marketing_recipients SET status='unknown',token='' WHERE id=?").run(
              item.id,
            );
            db.prepare("UPDATE marketing_campaigns SET status='needs_review' WHERE id=?").run(
              item.campaignId,
            );
            break;
          }
          db.prepare("UPDATE marketing_recipients SET status='pending' WHERE id=?").run(item.id);
          if (blocked === 'advisor') {
            excludedOwners.push(item.owner_id);
            continue;
          }
          break;
        }
        const providerId = await sendCampaignEmail(
          {
            to: item.email,
            subject: personalize(item.subject, recipient),
            text: `${personalize(item.body, recipient)}\n\nCodifika Technologies\nPara dejar de recibir estas comunicaciones: ${url}`,
            unsubscribeUrl: url,
            tag: item.campaignId,
            recipientId: item.id,
            html: content.html ? personalize(content.html, recipient, true) : undefined,
            inlineImages: content.images.map((image) => {
              const file = files.find((file) => file.id === image.id);
              if (!file) throw new Error('Missing inline image');
              return { cid: image.cid, contentType: file.mime, buffer: file.buffer };
            }),
            attachments: files
              .filter((file) => !content.images.some((image) => image.id === file.id))
              .map((file) => ({
                name: file.name,
                contentType: file.mime,
                buffer: file.buffer,
              })),
          },
          { email: user.email, name: user.name },
        );
        providerAccepted = true;
        db.prepare(
          `UPDATE marketing_recipients SET status='accepted',provider_id=?,token='' WHERE id=?`,
        ).run(providerId, item.id);
        finishDelivery(item.id, 'accepted', providerId);
      } catch (error) {
        const uncertain = providerAccepted || error instanceof DeliveryUncertainError;
        finishDelivery(item.id, uncertain ? 'unknown' : 'rejected');
        db.prepare(`UPDATE marketing_recipients SET status=?,last_error=?,token='' WHERE id=?`).run(
          uncertain ? 'unknown' : 'failed',
          'El proveedor no confirmó la aceptación. Revisión manual necesaria.',
          item.id,
        );
        db.prepare(`UPDATE marketing_campaigns SET status='needs_review' WHERE id=?`).run(
          item.campaignId,
        );
        break;
      }
      processed++;
      const remaining = db
        .prepare(
          `SELECT COUNT(*) AS count FROM marketing_recipients WHERE campaign_id=? AND status IN ('pending','processing','failed','unknown')`,
        )
        .get(item.campaignId) as { count: number };
      if (!remaining.count)
        db.prepare(
          `UPDATE marketing_campaigns SET status='completed' WHERE id=? AND status IN ('queued','sending','paused')`,
        ).run(item.campaignId);
    }
    return { processed, configured: true };
  } finally {
    db.prepare('DELETE FROM marketing_worker_lease WHERE id=1 AND owner=?').run(owner);
  }
}
export function handleMailgunWebhook(input: Record<string, unknown>) {
  const key = process.env.MAILGUN_WEBHOOK_SIGNING_KEY;
  if (!key) throw new HttpError(503, 'Webhook no configurado.');
  const signature = input.signature as Record<string, unknown> | undefined;
  const timestamp = String(signature?.timestamp || ''),
    token = String(signature?.token || ''),
    given = String(signature?.signature || '');
  if (
    !/^\d{10}$/.test(timestamp) ||
    Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 ||
    !token ||
    token.length > 200 ||
    !/^[a-f0-9]{64}$/i.test(given)
  )
    throw new HttpError(403, 'Firma no válida.');
  const expected = createHmac('sha256', key)
    .update(timestamp + token)
    .digest();
  if (!timingSafeEqual(expected, Buffer.from(given, 'hex')))
    throw new HttpError(403, 'Firma no válida.');
  const event = input['event-data'] as Record<string, unknown> | undefined;
  if (
    !event ||
    typeof event.id !== 'string' ||
    event.id.length > 200 ||
    typeof event.recipient !== 'string' ||
    event.recipient.length > 254
  )
    throw new HttpError(400, 'Evento no válido.');
  const db = businessDatabase();
  db.exec(
    'CREATE TABLE IF NOT EXISTS marketing_events(id TEXT PRIMARY KEY,created_at TEXT NOT NULL)',
  );
  const added = db
    .prepare('INSERT OR IGNORE INTO marketing_events VALUES(?,?)')
    .run(event.id, new Date().toISOString());
  if (!added.changes) return;
  const kind = String(event.event);
  if (
    ['unsubscribed', 'complained'].includes(kind) ||
    (kind === 'failed' && event.severity === 'permanent')
  )
    suppressEmail(event.recipient.toLowerCase(), kind);
}
