import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes, createHmac } from 'node:crypto';
import { zipSync, strToU8 } from 'fflate';
import '../apps/marketing/scripts/register-ts.mjs';
const root = process.cwd();
const directory = mkdtempSync(path.join(tmpdir(), 'codifika-marketing-test-'));
process.env.MARKETING_DATA_DIR = path.join(directory, 'staff');
process.env.CODIFIKA_DATA_DIR = path.join(directory, 'business');
process.env.MARKETING_ORIGIN = 'http://127.0.0.1:3003';
mkdirSync(process.env.MARKETING_DATA_DIR);
mkdirSync(process.env.CODIFIKA_DATA_DIR);
const roster = [
  {
    email: 'admin@example.com',
    name: 'QA Admin',
    agentId: 'qa-admin',
    role: 'admin',
    enabled: true,
  },
  { email: 'one@example.com', name: 'QA Uno', agentId: 'qa-one', role: 'advisor', enabled: true },
  { email: 'two@example.com', name: 'QA Dos', agentId: 'qa-two', role: 'advisor', enabled: true },
];
writeFileSync(path.join(process.env.MARKETING_DATA_DIR, 'advisors.json'), JSON.stringify(roster));
writeFileSync(
  path.join(process.env.CODIFIKA_DATA_DIR, 'agents.json'),
  JSON.stringify(roster.map((a) => ({ id: a.agentId, name: a.name, enabled: true, capacity: 10 }))),
);
process.chdir(path.join(root, 'apps/marketing'));
const { getAuth, createMarketingAuth, getActor } = await import('../apps/marketing/lib/auth.ts');
const { authDatabase } = await import('../apps/marketing/lib/storage.ts');
const { businessDatabase, createLead, updateLead, dashboard } =
  await import('../apps/marketing/lib/business.ts');
const { saveFile, readOwnedFile, extractEmails } = await import('../apps/marketing/lib/files.ts');
const { saveAttachment, readAttachment, deleteUnlinkedAttachment, selectAttachments } =
  await import('../apps/marketing/lib/attachments.ts');
const { validateAttachment, validateAttachmentSet } =
  await import('../apps/marketing/lib/attachment-policy.ts');
const {
  importContacts,
  createCampaign,
  previewCampaign,
  enqueueCampaign,
  unsubscribe,
  processCampaignBatch,
  handleMailgunWebhook,
} = await import('../apps/marketing/lib/campaigns.ts');
const password = randomBytes(24).toString('base64url');
const actors = [];
await getAuth();
for (const row of roster) {
  const response = await createMarketingAuth(true).api.signUpEmail({
    body: { email: row.email, password, name: row.name },
  });
  assert.equal(
    authDatabase().prepare('SELECT id FROM user WHERE email=?').get(row.email).id,
    response.user.id,
  );
  actors.push({ ...row, userId: response.user.id });
}
const [admin, one, two] = actors;
test('document extraction retains contact columns and reports duplicates and invalid addresses', async () => {
  const result = await extractEmails(
    Buffer.from(
      'correo,nombre,empresa\nana@empresa.test,Ana María,Empresa Norte\nana@empresa.test,Ana María,Empresa Norte\nincorrecto,No usar,Fuera',
    ),
    'csv',
  );
  assert.equal(result.contacts.length, 1);
  assert.equal(result.contacts[0].name, 'Ana María');
  assert.equal(result.contacts[0].company, 'Empresa Norte');
  assert.equal(result.duplicates, 1);
  assert.equal(result.invalid, 1);
});
test('campaign progress aggregates all states within the advisor scope', () => {
  const db = businessDatabase(),
    id = 'progress-fixture';
  db.prepare('INSERT INTO marketing_campaigns VALUES(?,?,?,?,?,?,?)').run(
    id,
    one.userId,
    'Progress fixture',
    'Subject',
    'Example message',
    'sending',
    new Date().toISOString(),
  );
  try {
    for (const [i, status] of [
      'pending',
      'processing',
      'accepted',
      'failed',
      'unknown',
      'suppressed',
    ].entries()) {
      const contact = `progress-contact-${i}`;
      db.prepare('INSERT INTO marketing_contacts VALUES(?,?,?,?,?,?)').run(
        contact,
        one.userId,
        `fixture-${i}@example.test`,
        'Fixture',
        new Date().toISOString(),
        new Date().toISOString(),
      );
      db.prepare(
        'INSERT INTO marketing_recipients(id,campaign_id,contact_id,email,status,token_hash,token) VALUES(?,?,?,?,?,?,?)',
      ).run(
        `progress-recipient-${i}`,
        id,
        contact,
        `fixture-${i}@example.test`,
        status,
        `fixture-hash-${i}`,
        '',
      );
    }
    const row = dashboard(one).campaigns.find((c) => c.id === id);
    assert.equal(row.total, 6);
    assert.equal(row.ownerName, one.name);
    for (const field of ['accepted', 'pending', 'processing', 'failed', 'uncertain', 'suppressed'])
      assert.equal(row[field], 1);
    assert.equal(
      dashboard(two).campaigns.some((c) => c.id === id),
      false,
    );
    assert.equal(
      dashboard(admin).campaigns.some((c) => c.id === id),
      false,
    );
  } finally {
    db.prepare('DELETE FROM marketing_recipients WHERE campaign_id=?').run(id);
    db.prepare('DELETE FROM marketing_campaigns WHERE id=?').run(id);
    db.prepare("DELETE FROM marketing_contacts WHERE id LIKE 'progress-contact-%'").run();
  }
});
test('login limits work without trusted IP headers and reject mailbox separator injection', async () => {
  const { rateLoginAttempt } = await import('../apps/marketing/lib/security.ts');
  for (let i = 0; i < 5; i++) rateLoginAttempt('limits@example.com');
  assert.throws(
    () => rateLoginAttempt('limits@example.com'),
    (error) => error.status === 429,
  );
  assert.throws(() => importContacts(one, { emails: ['name,other@example.com'] }));
  assert.throws(() => importContacts(one, { emails: ['.leading@example.com'] }));
});
test('allowlisted one-use magic links verify email without real delivery', async () => {
  const originalFetch = globalThis.fetch;
  let delivered = '';
  let calls = 0;
  process.env.MAILGUN_API_KEY = randomBytes(24).toString('hex');
  process.env.MAILGUN_DOMAIN = 'mg.example.com';
  process.env.MAILGUN_FROM = 'noreply@mg.example.com';
  globalThis.fetch = async (_url, options) => {
    calls++;
    delivered = options.body.get('text');
    return Response.json({ id: '<fixture-login>' });
  };
  try {
    const auth = await getAuth();
    await auth.api.signInMagicLink({
      headers: new Headers(),
      body: { email: 'outsider@example.com' },
    });
    assert.equal(calls, 0);
    await auth.api.signInMagicLink({ headers: new Headers(), body: { email: admin.email } });
    assert.equal(calls, 1);
    const link = new URL(delivered.match(/https?:\/\/\S+/)[0]);
    const token = link.searchParams.get('token');
    assert.ok(token);
    const result = await auth.api.magicLinkVerify({
      headers: new Headers(),
      query: { token },
      asResponse: true,
    });
    assert.equal(result.status, 200);
    assert.equal(
      authDatabase().prepare('SELECT emailVerified FROM user WHERE email=?').get(admin.email)
        .emailVerified,
      1,
    );
    const second = await auth.api.magicLinkVerify({
      headers: new Headers(),
      query: { token },
      asResponse: true,
    });
    assert.notEqual(second.status, 200);
    assert.ok(!second.headers.get('set-cookie')?.includes('session_token'));
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.MAILGUN_API_KEY;
  }
});
test('staff authentication is separate, allowlisted and revocable', async () => {
  await assert.rejects(() =>
    createMarketingAuth(true).api.signUpEmail({
      body: { email: 'outsider@example.com', password, name: 'Unknown' },
    }),
  );
  const auth = await getAuth();
  const response = await auth.api.signInEmail({
    body: { email: one.email, password },
    asResponse: true,
  });
  assert.equal(response.status, 200);
  const cookies = response.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  assert.match(cookies, /codifika-marketing/);
  assert.doesNotMatch(cookies, /Domain=/i);
  assert.equal((await getActor(new Headers({ cookie: cookies }))).role, 'advisor');
  writeFileSync(
    path.join(process.env.MARKETING_DATA_DIR, 'advisors.json'),
    JSON.stringify(roster.map((a) => (a.email === one.email ? { ...a, enabled: false } : a))),
  );
  assert.equal(await getActor(new Headers({ cookie: cookies })), null);
  writeFileSync(path.join(process.env.MARKETING_DATA_DIR, 'advisors.json'), JSON.stringify(roster));
  assert.equal(await getActor(new Headers()), null);
});
test('every workspace is personal including administrators, with persistent revenue', async () => {
  const contact = (actor) =>
    createLead(actor, {
      name: 'QA Contacto',
      email: 'contact@example.com',
      message: 'Contexto de oportunidad de prueba aislada.',
      consent: 'yes',
    });
  const a = contact(one),
    b = contact(two);
  assert.equal(dashboard(one).leads.length, 1);
  assert.equal(dashboard(two).leads.length, 1);
  assert.equal(dashboard(admin).leads.length, 0);
  contact(admin);
  assert.equal(dashboard(admin).leads.length, 1);
  assert.deepEqual(dashboard(admin).agents, [{ id: admin.agentId, name: admin.name }]);
  assert.deepEqual(dashboard(one).agents, [{ id: one.agentId, name: one.name }]);
  assert.equal(updateLead(admin, { id: a.id, status: 'won', amount: '10' }), false);
  assert.throws(() =>
    createLead(admin, {
      name: 'QA Contacto',
      email: 'contact@example.com',
      message: 'Asignación de prueba a un perfil ajeno.',
      consent: 'yes',
      agentId: one.agentId,
    }),
  );
  assert.equal(updateLead(two, { id: a.id, status: 'won', amount: '10' }), false);
  updateLead(one, { id: a.id, status: 'won', amount: '1200.25', note: 'Nota privada de prueba' });
  assert.equal(dashboard(one).stats.revenueCents, 120025);
  assert.equal(dashboard(two).stats.revenueCents, 0);
  const saved = await saveFile(one, 'contactos.txt', Buffer.from('uno@example.com'));
  await assert.rejects(() => readOwnedFile(two, saved.id));
  await assert.rejects(
    () => readOwnedFile(admin, saved.id),
    (e) => e.status === 404,
  );
  assert.equal(dashboard(two).files.length, 0);
  assert.equal(dashboard(admin).files.length, 0);
  assert.ok(b.id);
});
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS8sAAAAASUVORK5CYII=',
  'base64',
);
test('attachment validation enforces type, content, names and campaign limits', () => {
  assert.equal(validateAttachment('imagen.png', png, 'image/png').mime, 'image/png');
  assert.equal(
    validateAttachment('documento.pdf', pdf(), 'application/pdf').mime,
    'application/pdf',
  );
  for (const [name, bytes, mime] of [
    ['vector.svg', Buffer.from('<svg/>'), 'image/svg+xml'],
    ['imagen.png', Buffer.from('not an image'), 'image/png'],
    ['imagen.png', png, 'application/pdf'],
    ['../imagen.png', png, 'image/png'],
    ['imagen\r\n.png', png, 'image/png'],
    ['imagen.png', Buffer.alloc(5 * 1024 * 1024 + 1), 'image/png'],
    ['vacio.pdf', Buffer.alloc(0), 'application/pdf'],
  ])
    assert.throws(() => validateAttachment(name, bytes, mime), name);
  assert.throws(() => validateAttachmentSet(Array.from({ length: 6 }, () => ({ size: 1 }))));
  assert.throws(() =>
    validateAttachmentSet([{ size: 5 * 1024 * 1024 }, { size: 5 * 1024 * 1024 + 1 }]),
  );
  assert.doesNotThrow(() =>
    validateAttachmentSet([{ size: 5 * 1024 * 1024 }, { size: 5 * 1024 * 1024 }]),
  );
});
test('attachments belong only to their owner and are bound immutably to reviewed campaigns', async () => {
  const image = await saveAttachment(one, 'presentacion.png', png, 'image/png');
  const document = await saveAttachment(one, 'propuesta.pdf', pdf(), 'application/pdf');
  assert.deepEqual((await readAttachment(one, image.id)).buffer, png);
  for (const actor of [two, admin]) {
    await assert.rejects(
      () => readAttachment(actor, image.id),
      (e) => e.status === 404,
    );
    await assert.rejects(
      () => deleteUnlinkedAttachment(actor, image.id),
      (e) => e.status === 404,
    );
    assert.throws(
      () => selectAttachments(actor, [image.id]),
      (e) => e.status === 404,
    );
    const before = dashboard(actor).campaigns.length;
    assert.throws(
      () =>
        createCampaign(actor, {
          name: 'No permitido',
          subject: 'Adjunto ajeno',
          body: 'Mensaje de prueba con un adjunto que pertenece a otro perfil.',
          attachmentIds: [image.id],
        }),
      (e) => e.status === 404,
    );
    assert.equal(dashboard(actor).campaigns.length, before);
  }
  assert.throws(
    () => selectAttachments(one, [image.id, image.id]),
    (e) => e.status === 400,
  );
  const campaign = createCampaign(one, {
    name: 'Con adjuntos',
    subject: 'Propuesta con documentos',
    body: 'Mensaje de prueba con imagen y PDF privados del perfil.',
    attachmentIds: [image.id, document.id],
  });
  const preview = previewCampaign(one, campaign.id);
  assert.deepEqual(
    preview.attachments.map((f) => f.name),
    ['presentacion.png', 'propuesta.pdf'],
  );
  assert.equal(JSON.stringify(preview).includes('sha256'), false);
  assert.throws(
    () => previewCampaign(admin, campaign.id),
    (e) => e.status === 404,
  );
  await assert.rejects(
    () => deleteUnlinkedAttachment(one, image.id),
    (e) => e.status === 409,
  );
  businessDatabase()
    .prepare('DELETE FROM marketing_campaign_attachments WHERE campaign_id=? AND attachment_id=?')
    .run(campaign.id, document.id);
  assert.notEqual(previewCampaign(one, campaign.id).revision, preview.revision);
  await deleteUnlinkedAttachment(one, document.id);
  await assert.rejects(
    () => readAttachment(one, document.id),
    (e) => e.status === 404,
  );
});
function office(extension) {
  const contentTypes =
    '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>';
  const files = { '[Content_Types].xml': strToU8(contentTypes) };
  if (extension === 'docx') {
    files['word/document.xml'] = strToU8(
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>doc@example.com</w:t></w:r></w:p></w:body></w:document>',
    );
    files['_rels/.rels'] = strToU8(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    );
  } else {
    files['xl/workbook.xml'] = strToU8(
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Contacts" sheetId="1" r:id="rId1"/></sheets></workbook>',
    );
    files['xl/_rels/workbook.xml.rels'] = strToU8(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    );
    files['xl/worksheets/sheet1.xml'] = strToU8(
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>excel@example.com</t></is></c></row></sheetData></worksheet>',
    );
  }
  return Buffer.from(zipSync(files));
}
function pdf() {
  let text = '%PDF-1.4\n';
  const offsets = [0];
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const stream = 'BT /F1 12 Tf 40 700 Td (pdf@example.com) Tj ET';
  objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(text));
    text += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(text);
  text += `xref\n0 6\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((n) => String(n).padStart(10, '0') + ' 00000 n ')
    .join('\n')}\ntrailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(text);
}
test('extracts CSV TXT XLSX DOCX PDF and rejects unsupported, binary and oversized input', async () => {
  for (const [ext, buffer, expected] of [
    ['csv', Buffer.from('correo\nCSV@example.com\ncsv@example.com'), 'csv@example.com'],
    ['txt', Buffer.from('Contacto: text@example.com.'), 'text@example.com'],
    ['xlsx', office('xlsx'), 'excel@example.com'],
    ['docx', office('docx'), 'doc@example.com'],
    ['pdf', pdf(), 'pdf@example.com'],
  ]) {
    const result = await extractEmails(buffer, ext);
    assert.deepEqual(result.emails, [expected], ext);
  }
  await assert.rejects(() => saveFile(one, 'archivo.exe', Buffer.from('bad')));
  await assert.rejects(() => saveFile(one, 'archivo.pdf', Buffer.from('bad')));
  await assert.rejects(() => saveFile(one, 'archivo.txt', Buffer.alloc(5 * 1024 * 1024 + 1)));
  await assert.rejects(() => extractEmails(Buffer.from([0, 1, 2]), 'txt'));
  await assert.rejects(() =>
    extractEmails(
      Buffer.from(
        zipSync({ '[Content_Types].xml': strToU8('x'), 'large.xml': strToU8('x'.repeat(9000000)) }),
      ),
      'xlsx',
    ),
  );
});
test('campaigns require permission, preview confirmation and provider activation; delivery is never retried after uncertainty', async () => {
  const image = await saveAttachment(one, 'correo.png', png, 'image/png');
  const document = await saveAttachment(one, 'correo.pdf', pdf(), 'application/pdf');
  importContacts(one, {
    emails: ['one@recipient.example', 'ONE@recipient.example', 'pending@recipient.example'],
  });
  const campaign = createCampaign(one, {
    name: 'Prueba aislada',
    subject: 'Mensaje de prueba',
    body: 'Contenido de prueba para un destinatario autorizado.',
    attachmentIds: [image.id, document.id],
  });
  assert.equal(previewCampaign(one, campaign.id).recipients.length, 0);
  assert.throws(() => previewCampaign(two, campaign.id));
  assert.throws(() => enqueueCampaign(one, { id: campaign.id }));
  importContacts(one, {
    emails: ['one@recipient.example'],
    consent: true,
    source: 'Formulario de prueba con aceptación registrada',
  });
  assert.equal(previewCampaign(one, campaign.id).recipients.length, 1);
  process.env.MAILGUN_API_KEY = randomBytes(24).toString('hex');
  process.env.MAILGUN_DOMAIN = 'mg.example.com';
  process.env.MAILGUN_FROM = 'noreply@mg.example.com';
  process.env.MARKETING_SEND_ENABLED = 'true';
  process.env.MARKETING_ORIGIN = 'https://marketing.example.com';
  process.env.MAILGUN_WEBHOOK_SIGNING_KEY = randomBytes(32).toString('hex');
  const preview = previewCampaign(one, campaign.id);
  assert.throws(() =>
    enqueueCampaign(one, { id: campaign.id, revision: preview.revision, confirmation: 'ENVIAR 2' }),
  );
  enqueueCampaign(one, { id: campaign.id, revision: preview.revision, confirmation: 'ENVIAR 1' });
  assert.throws(() =>
    enqueueCampaign(one, { id: campaign.id, revision: preview.revision, confirmation: 'ENVIAR 1' }),
  );
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url, options) => {
    calls++;
    assert.equal(new URL(url).hostname, 'api.mailgun.net');
    assert.equal(options.body.get('to'), 'one@recipient.example');
    const attached = options.body.getAll('attachment');
    assert.deepEqual(
      attached.map((f) => [f.name, f.type]),
      [
        ['correo.png', 'image/png'],
        ['correo.pdf', 'application/pdf'],
      ],
    );
    assert.deepEqual(Buffer.from(await attached[0].arrayBuffer()), png);
    assert.deepEqual(Buffer.from(await attached[1].arrayBuffer()), pdf());
    assert.equal(options.body.has('cc'), false);
    assert.equal(options.body.has('bcc'), false);
    assert.match(
      options.body.get('h:List-Unsubscribe'),
      /^<https:\/\/marketing.example.com\/baja\?token=/,
    );
    return Response.json({ id: '<fixture-provider-id>' });
  };
  try {
    const db = businessDatabase();
    const token = db
      .prepare('SELECT token FROM marketing_recipients WHERE campaign_id=?')
      .get(campaign.id).token;
    assert.equal((await processCampaignBatch()).processed, 1);
    assert.equal((await processCampaignBatch()).processed, 0);
    assert.equal(calls, 1);
    assert.equal(
      db.prepare('SELECT status FROM marketing_campaigns WHERE id=?').get(campaign.id).status,
      'completed',
    );
    assert.equal(unsubscribe(token), true);
    assert.equal(previewCampaign(one, campaign.id).recipients.length, 0);
    importContacts(one, {
      emails: ['second@recipient.example'],
      consent: true,
      source: 'Permiso de prueba para un segundo contacto',
    });
    const next = createCampaign(one, {
      name: 'Segundo borrador',
      subject: 'Prueba sin red',
      body: 'Contenido de prueba para verificar respuesta incierta.',
    });
    const v = previewCampaign(one, next.id);
    enqueueCampaign(one, { id: next.id, revision: v.revision, confirmation: 'ENVIAR 1' });
    globalThis.fetch = async () => {
      calls++;
      throw new Error('network timeout fixture');
    };
    await processCampaignBatch();
    await processCampaignBatch();
    assert.equal(calls, 2);
    assert.equal(
      db.prepare('SELECT status FROM marketing_campaigns WHERE id=?').get(next.id).status,
      'needs_review',
    );
    const timestamp = String(Math.floor(Date.now() / 1000)),
      nonce = 'fixture-webhook-token';
    const sign = createHmac('sha256', process.env.MAILGUN_WEBHOOK_SIGNING_KEY)
      .update(timestamp + nonce)
      .digest('hex');
    const event = {
      signature: { timestamp, token: nonce, signature: sign },
      'event-data': {
        id: 'fixture-event',
        recipient: 'second@recipient.example',
        event: 'complained',
      },
    };
    assert.throws(() =>
      handleMailgunWebhook({
        ...event,
        signature: { ...event.signature, signature: '0'.repeat(64) },
      }),
    );
    handleMailgunWebhook(event);
    handleMailgunWebhook(event);
    assert.equal(
      db
        .prepare('SELECT COUNT(*) AS n FROM marketing_suppressions WHERE email=?')
        .get('second@recipient.example').n,
      1,
    );
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.MAILGUN_API_KEY;
    process.env.MARKETING_SEND_ENABLED = 'false';
    process.env.MARKETING_ORIGIN = 'http://127.0.0.1:3003';
  }
});
test('a modified private attachment stops the worker before contacting Mailgun', async () => {
  const document = await saveAttachment(two, 'integridad.pdf', pdf(), 'application/pdf');
  importContacts(two, {
    emails: ['integrity@recipient.example'],
    consent: true,
    source: 'Autorización ficticia para una prueba de integridad',
  });
  const campaign = createCampaign(two, {
    name: 'Integridad',
    subject: 'No debe enviarse',
    body: 'Prueba aislada de integridad de un adjunto antes de enviar.',
    attachmentIds: [document.id],
  });
  const originalFetch = globalThis.fetch;
  let calls = 0;
  process.env.MAILGUN_API_KEY = randomBytes(24).toString('hex');
  process.env.MARKETING_SEND_ENABLED = 'true';
  process.env.MARKETING_ORIGIN = 'https://marketing.example.com';
  globalThis.fetch = async () => {
    calls++;
    throw new Error('Unexpected network');
  };
  try {
    const preview = previewCampaign(two, campaign.id);
    enqueueCampaign(two, { id: campaign.id, revision: preview.revision, confirmation: 'ENVIAR 1' });
    writeFileSync(
      path.join(process.env.MARKETING_DATA_DIR, 'attachments', document.id),
      Buffer.from('tampered'),
    );
    await assert.rejects(
      () => readAttachment(two, document.id),
      (e) => e.status === 409,
    );
    await processCampaignBatch();
    await processCampaignBatch();
    assert.equal(calls, 0);
    assert.equal(dashboard(two).campaigns.find((c) => c.id === campaign.id).status, 'needs_review');
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.MAILGUN_API_KEY;
    process.env.MARKETING_SEND_ENABLED = 'false';
    process.env.MARKETING_ORIGIN = 'http://127.0.0.1:3003';
  }
});

test('rich campaign content preserves private image ownership, separates PDF and binds HTML to the review', async () => {
  const image = await saveAttachment(one, 'contenido.png', png, 'image/png');
  const document = await saveAttachment(one, 'contenido.pdf', pdf(), 'application/pdf');
  const input = {
    name: 'Contenido enriquecido',
    subject: 'Revisión de HTML',
    html: '<p>Mensaje de prueba con contenido enriquecido y una imagen.</p><img src="cid:contenido.png">',
    inlineImages: [{ id: image.id, cid: 'contenido.png' }],
    attachmentIds: [document.id],
  };
  assert.throws(
    () => createCampaign(two, input),
    (e) => e.status === 404,
  );
  assert.throws(
    () => createCampaign(admin, input),
    (e) => e.status === 404,
  );
  assert.throws(
    () => createCampaign(one, { ...input, inlineImages: [] }),
    (e) => e.status === 400,
  );
  assert.throws(
    () =>
      createCampaign(one, {
        ...input,
        inlineImages: [{ id: document.id, cid: 'contenido.png' }],
        attachmentIds: [],
      }),
    (e) => e.status === 400,
  );
  const campaign = createCampaign(one, input);
  const preview = previewCampaign(one, campaign.id, []);
  assert.match(preview.campaign.html, /cid:contenido.png/);
  assert.match(preview.campaign.body, /contenido enriquecido/);
  assert.equal(preview.attachments.length, 1);
  assert.equal(preview.attachments[0].mime, 'application/pdf');
  assert.equal(preview.inlineImages.length, 1);
  assert.equal(preview.inlineImages[0].id, image.id);
  assert.throws(
    () => previewCampaign(two, campaign.id),
    (e) => e.status === 404,
  );
  assert.throws(
    () => previewCampaign(admin, campaign.id),
    (e) => e.status === 404,
  );
  await assert.rejects(
    () => deleteUnlinkedAttachment(one, image.id),
    (e) => e.status === 409,
  );
  businessDatabase()
    .prepare('UPDATE marketing_campaign_content SET html=? WHERE campaign_id=?')
    .run(
      '<p>El contenido cambió después de revisar la campaña.</p><img src="cid:contenido.png">',
      campaign.id,
    );
  assert.notEqual(previewCampaign(one, campaign.id, []).revision, preview.revision);
  importContacts(one, {
    emails: ['rich@recipient.example'],
    consent: true,
    source: 'Autorización ficticia para comprobar envío HTML',
  });
  const contact = previewCampaign(one, campaign.id).recipients.find(
    (contact) => contact.email === 'rich@recipient.example',
  );
  const fresh = previewCampaign(one, campaign.id, [contact.id]);
  const keys = [
    'MAILGUN_API_KEY',
    'MAILGUN_DOMAIN',
    'MAILGUN_FROM',
    'MARKETING_SEND_ENABLED',
    'MARKETING_ORIGIN',
  ];
  const values = keys.map((key) => process.env[key]);
  Object.assign(process.env, {
    MAILGUN_API_KEY: randomBytes(24).toString('hex'),
    MAILGUN_DOMAIN: 'marketing.example.test',
    MAILGUN_FROM: 'advisor@marketing.example.test',
    MARKETING_SEND_ENABLED: 'true',
    MARKETING_ORIGIN: 'https://marketing.example.test',
  });
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (_url, request) => {
    calls++;
    assert.equal(request.body.get('to'), 'rich@recipient.example');
    assert.match(request.body.get('html'), /cid:contenido.png/);
    assert.equal(request.body.get('inline').name, 'contenido.png');
    assert.equal(request.body.get('attachment').name, 'contenido.pdf');
    return Response.json({ id: 'mock-rich-message' });
  };
  try {
    assert.throws(
      () =>
        enqueueCampaign(one, {
          id: campaign.id,
          contactIds: [contact.id],
          revision: preview.revision,
          confirmation: 'ENVIAR 1',
        }),
      (error) => error.status === 409,
    );
    enqueueCampaign(one, {
      id: campaign.id,
      contactIds: [contact.id],
      revision: fresh.revision,
      confirmation: 'ENVIAR 1',
    });
    await processCampaignBatch();
    assert.equal(calls, 1);
    assert.equal(
      dashboard(one).campaigns.find((row) => row.id === campaign.id).status,
      'completed',
    );
  } finally {
    globalThis.fetch = originalFetch;
    keys.forEach((key, index) => {
      if (values[index] === undefined) delete process.env[key];
      else process.env[key] = values[index];
    });
  }
});
test('personalized campaigns bind reviewed profiles and snapshot each recipient before delivery', async () => {
  const keys = [
    'MAILGUN_API_KEY',
    'MAILGUN_DOMAIN',
    'MAILGUN_FROM',
    'MARKETING_SEND_ENABLED',
    'MARKETING_ORIGIN',
  ];
  const previous = keys.map((key) => process.env[key]);
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, {
    MAILGUN_API_KEY: randomBytes(24).toString('hex'),
    MAILGUN_DOMAIN: 'marketing.example.test',
    MAILGUN_FROM: 'advisor@marketing.example.test',
    MARKETING_SEND_ENABLED: 'true',
    MARKETING_ORIGIN: 'https://marketing.example.test',
  });
  try {
    importContacts(two, {
      contacts: [{ email: 'personalized@example.test', name: '', company: '' }],
      consent: true,
      source: 'Autorización ficticia de prueba personalizada',
    });
    const contact = dashboard(two).contacts.find(
      (item) => item.email === 'personalized@example.test',
    );
    const campaign = createCampaign(two, {
      name: 'Personalización',
      contactIds: [contact.id],
      subject: 'Hola {{nombre}}',
      html: '<p>Hola [Nombre de Cliente], una propuesta para {{empresa}}.</p>',
    });
    const incomplete = previewCampaign(two, campaign.id, [contact.id]);
    assert.deepEqual(incomplete.incomplete, [contact.id]);
    assert.throws(
      () =>
        enqueueCampaign(two, {
          id: campaign.id,
          contactIds: [contact.id],
          revision: incomplete.revision,
          confirmation: 'ENVIAR 1',
        }),
      (error) => error.status === 400,
    );
    importContacts(two, {
      contacts: [{ email: contact.email, name: 'Ana <prueba>', company: 'Norte & Sur' }],
    });
    const reviewed = previewCampaign(two, campaign.id, [contact.id]);
    assert.deepEqual(
      previewCampaign(two, campaign.id).recipients.map((item) => item.id),
      [contact.id],
    );
    assert.notEqual(reviewed.revision, incomplete.revision);
    assert.equal(reviewed.incomplete.length, 0);
    assert.throws(
      () =>
        enqueueCampaign(two, {
          id: campaign.id,
          contactIds: [contact.id],
          revision: incomplete.revision,
          confirmation: 'ENVIAR 1',
        }),
      (error) => error.status === 409,
    );
    enqueueCampaign(two, {
      id: campaign.id,
      contactIds: [contact.id],
      revision: reviewed.revision,
      confirmation: 'ENVIAR 1',
    });
    importContacts(two, {
      contacts: [{ email: contact.email, name: 'Cambio posterior', company: 'Otra empresa' }],
    });
    let calls = 0;
    globalThis.fetch = async (_url, options) => {
      calls++;
      assert.equal(options.body.get('subject'), 'Hola Ana <prueba>');
      assert.match(options.body.get('html'), /Ana &lt;prueba&gt;/);
      assert.match(options.body.get('html'), /Norte &amp; Sur/);
      assert.doesNotMatch(options.body.get('text'), /Cambio posterior|\{\{/);
      return Response.json({ id: 'mock-personalized' });
    };
    await processCampaignBatch();
    assert.equal(calls, 1);
    assert.equal(
      dashboard(one).contacts.some((item) => item.email === contact.email),
      false,
    );
    assert.throws(
      () =>
        importContacts(two, {
          contacts: [{ email: contact.email, name: 'Inyección\r\nOtra', company: '' }],
        }),
      (error) => error.status === 400,
    );
  } finally {
    globalThis.fetch = originalFetch;
    keys.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    });
  }
});
