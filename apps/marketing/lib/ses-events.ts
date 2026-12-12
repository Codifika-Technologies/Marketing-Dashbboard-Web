import { businessDatabase, fingerprint } from './business';
import { suppressEmail, evaluateDeliveryHealth } from './delivery-budget';
import { HttpError } from './security';
import type { SnsNotification } from './sns';

const priorities: Record<string, number> = {
  deferred: 1,
  delivered: 2,
  rejected: 3,
  bounced: 4,
  complained: 5,
};
type Event = {
  eventType?: string;
  notificationType?: string;
  mail?: {
    messageId?: string;
    sendingAccountId?: string;
    destination?: string[];
    tags?: Record<string, string[]>;
  };
  bounce?: { bounceType?: string; bouncedRecipients?: { emailAddress?: string }[] };
  complaint?: { complainedRecipients?: { emailAddress?: string }[] };
};

// Only call with an envelope returned by verifySns. Store a digest, never the raw email payload.
export function applySesNotification(envelope: SnsNotification) {
  let event: Event;
  try {
    event = JSON.parse(envelope.Message) as Event;
  } catch {
    throw new HttpError(400, 'Evento no válido.');
  }
  if (
    !event ||
    typeof event !== 'object' ||
    !event.mail ||
    event.mail.sendingAccountId !== envelope.TopicArn.split(':')[4] ||
    typeof event.mail.messageId !== 'string' ||
    event.mail.messageId.length > 200 ||
    !Array.isArray(event.mail.destination) ||
    event.mail.destination.length !== 1 ||
    typeof event.mail.destination[0] !== 'string'
  )
    throw new HttpError(400, 'Evento no válido.');
  const db = businessDatabase();
  db.exec('BEGIN IMMEDIATE');
  try {
    const digest = fingerprint(envelope.Message);
    const existing = db
      .prepare('SELECT payload_hash FROM marketing_ses_events WHERE id=?')
      .get(envelope.MessageId) as { payload_hash: string } | undefined;
    if (existing) {
      if (existing.payload_hash !== digest) throw new HttpError(409, 'Evento no válido.');
      db.exec('COMMIT');
      return { duplicate: true, applied: false };
    }
    db.prepare('INSERT INTO marketing_ses_events VALUES(?,?,?)').run(
      envelope.MessageId,
      digest,
      Date.now(),
    );
    const mail = event.mail;
    const email = mail.destination![0].toLowerCase();
    // Tags also cover an event arriving before the SendEmail HTTP response is saved.
    const row = db
      .prepare(
        `SELECT r.id,r.email,r.provider_id,r.campaign_id FROM marketing_recipients r
      JOIN marketing_send_attempts a ON a.recipient_id=r.id
      WHERE r.email=? AND r.status IN ('processing','accepted','unknown') AND
      (r.provider_id=? OR (r.provider_id IS NULL AND r.id=? AND r.campaign_id=?)) LIMIT 1`,
      )
      .get(
        email,
        mail.messageId!,
        mail.tags?.recipient?.[0] || '',
        mail.tags?.campaign?.[0] || '',
      ) as
      { id: string; email: string; provider_id: string | null; campaign_id: string } | undefined;
    if (!row) {
      db.exec('COMMIT');
      return { duplicate: false, applied: false };
    }
    const kind = event.eventType || event.notificationType;
    let state: string | null = null;
    if (kind === 'Delivery') state = 'delivered';
    if (kind === 'Reject') state = 'rejected';
    if (kind === 'DeliveryDelay') state = 'deferred';
    if (
      kind === 'Bounce' &&
      event.bounce?.bouncedRecipients?.some((r) => r.emailAddress?.toLowerCase() === email)
    )
      state = event.bounce.bounceType === 'Permanent' ? 'bounced' : 'deferred';
    if (
      kind === 'Complaint' &&
      event.complaint?.complainedRecipients?.some((r) => r.emailAddress?.toLowerCase() === email)
    )
      state = 'complained';
    if (state) {
      // Bind the provider ID immediately so another message cannot reuse the tag fallback.
      db.prepare(
        'UPDATE marketing_recipients SET provider_id=COALESCE(provider_id,?) WHERE id=?',
      ).run(mail.messageId!, row.id);
      const prior = db
        .prepare('SELECT state FROM marketing_recipient_delivery WHERE recipient_id=?')
        .get(row.id) as { state: string } | undefined;
      if (!prior || priorities[state] > priorities[prior.state])
        db.prepare(
          'INSERT INTO marketing_recipient_delivery VALUES(?,?,?) ON CONFLICT(recipient_id) DO UPDATE SET state=excluded.state,updated_at=excluded.updated_at',
        ).run(row.id, state, Date.now());
      if (state === 'bounced' || state === 'complained') suppressEmail(email, state);
      if (state === 'complained')
        db.prepare("INSERT OR IGNORE INTO marketing_delivery_hold VALUES(1,'complaint',?)").run(
          Date.now(),
        );
      if (state === 'rejected')
        db.prepare("UPDATE marketing_campaigns SET status='needs_review' WHERE id=?").run(
          row.campaign_id,
        );
      evaluateDeliveryHealth();
    }
    db.exec('COMMIT');
    return { duplicate: false, applied: !!state };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
