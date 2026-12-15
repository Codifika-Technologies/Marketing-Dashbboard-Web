import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports, registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { SESv2Client } from '@aws-sdk/client-sesv2';
import '../apps/marketing/scripts/register-ts.mjs';

const root = process.cwd();
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('@/'))
      return next(
        pathToFileURL(path.join(root, 'apps/marketing', specifier.slice(2) + '.ts')).href,
        context,
      );
    return next(specifier, context);
  },
});

// These integration tests only use temporary databases, fictional credentials and a stubbed SDK.
const blockNetwork = () => {
  throw new Error('Unexpected network access in local campaign test');
};
globalThis.fetch = blockNetwork;
http.request = https.request = blockNetwork;
syncBuiltinESMExports();
const directory = mkdtempSync(path.join(tmpdir(), 'codifika-campaign-controls-'));
Object.assign(process.env, {
  MARKETING_DATA_DIR: path.join(directory, 'auth'),
  CODIFIKA_DATA_DIR: path.join(directory, 'business'),
  MARKETING_ORIGIN: 'http://127.0.0.1:3004',
  MARKETING_AUTH_SECRET: randomBytes(48).toString('base64url'),
  MARKETING_EMAIL_PROVIDER: 'ses',
  MARKETING_SEND_ENABLED: 'true',
  AWS_REGION: 'us-east-2',
  AWS_ACCESS_KEY_ID: randomBytes(10).toString('hex'),
  AWS_SECRET_ACCESS_KEY: randomBytes(30).toString('base64'),
  AWS_SESSION_TOKEN: '',
  SES_DOMAIN: 'marketing.codifika.net',
  SES_SENDER_MODE: 'account',
  SES_FEEDBACK_EMAIL: '',
  SES_CONFIGURATION_SET: 'my-first-configuration-set',
  MARKETING_ADVISOR_DAILY_LIMIT: '300',
  MARKETING_GLOBAL_DAILY_LIMIT: '3000',
  MARKETING_SEND_RATE_PER_SECOND: '14',
});
mkdirSync(process.env.MARKETING_DATA_DIR);
mkdirSync(process.env.CODIFIKA_DATA_DIR);
const roster = ['one', 'two', 'admin'].map((name) => ({
  email: `${name}@marketing.codifika.net`,
  name: `QA ${name}`,
  agentId: `qa-${name}`,
  role: name === 'admin' ? 'admin' : 'advisor',
  enabled: true,
}));
writeFileSync(path.join(process.env.MARKETING_DATA_DIR, 'advisors.json'), JSON.stringify(roster));
const { getAuth, createMarketingAuth } = await import('../apps/marketing/lib/auth.ts');
const { businessDatabase } = await import('../apps/marketing/lib/business.ts');
const {
  importContacts,
  createCampaign,
  previewCampaign,
  enqueueCampaign,
  controlCampaign,
  processCampaignBatch,
} = await import('../apps/marketing/lib/campaigns.ts');
const { POST } = await import('../apps/marketing/app/api/workspace/route.ts');
await getAuth();
const actors = [];
for (const row of roster) {
  const password = randomBytes(24).toString('base64url');
  const result = await createMarketingAuth(true).api.signUpEmail({
    body: { email: row.email, name: row.name, password },
  });
  actors.push({ ...row, userId: result.user.id, password });
}
const [one, two, admin] = actors;
process.env.MARKETING_ORIGIN = 'https://marketing.example.test';
const db = businessDatabase();
const originalSend = SESv2Client.prototype.send;
beforeEach(() => {
  process.env.MARKETING_SEND_ENABLED = 'true';
  db.prepare('DELETE FROM marketing_delivery_hold').run();
  SESv2Client.prototype.send = async () => {
    throw new Error('Unexpected SDK call');
  };
});
afterEach(() => {
  // Only the fictional database belonging to this test file is touched.
  assert.equal(path.dirname(directory), path.resolve(tmpdir()));
  db.prepare(
    "UPDATE marketing_campaigns SET status='completed' WHERE status IN ('queued','sending','paused')",
  ).run();
  SESv2Client.prototype.send = originalSend;
});
function campaign(actor = one, count = 1, queue = true) {
  const contacts = Array.from({ length: count }, (_, index) => ({
    email: `${randomUUID()}@example.test`,
    name: `Nombre original ${index}`,
    company: 'Empresa original',
  }));
  importContacts(actor, {
    contacts,
    consent: true,
    source: 'Autorización ficticia de QA local aislada',
  });
  const contactIds = contacts.map(
    ({ email }) =>
      db
        .prepare('SELECT id FROM marketing_contacts WHERE owner_id=? AND email=?')
        .get(actor.userId, email).id,
  );
  const result = createCampaign(actor, {
    name: 'Campaña de prueba local',
    subject: 'Hola {{nombre}}',
    body: 'Contenido ficticio para {{empresa}} sin enviar a Internet.',
    contactIds,
  });
  if (queue) {
    const review = previewCampaign(actor, result.id);
    enqueueCampaign(actor, {
      id: result.id,
      revision: review.revision,
      publish: true,
      recipientCount: count,
    });
  }
  return { ...result, contacts, contactIds };
}
const status = (id) =>
  db.prepare('SELECT status FROM marketing_campaigns WHERE id=?').get(id).status;
const control = (actor, id, action) => controlCampaign(actor, { id, control: action });
const hasStatus = (expected) => (error) => error.status === expected;

test('pause is owned, idempotent and available with delivery disabled; resume respects provider and holds', async () => {
  const draft = campaign(one, 1, false);
  assert.throws(() => control(one, draft.id, 'pause'), hasStatus(409));
  const item = campaign();
  for (const other of [two, admin])
    assert.throws(() => control(other, item.id, 'pause'), hasStatus(404));
  assert.throws(() => control(one, item.id, 'retry'), hasStatus(400));
  assert.throws(() => control(one, item.id, ['pause']), hasStatus(400));
  process.env.MARKETING_SEND_ENABLED = 'false';
  assert.deepEqual(control(one, item.id, 'pause'), { status: 'paused' });
  assert.deepEqual(control(one, item.id, 'pause'), { status: 'paused' });
  assert.equal(
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM marketing_audit WHERE record_id=? AND action='campaign.paused'",
      )
      .get(item.id).n,
    1,
  );
  assert.equal((await processCampaignBatch()).processed, 0);
  assert.throws(() => control(one, item.id, 'resume'), hasStatus(503));
  process.env.MARKETING_SEND_ENABLED = 'true';
  db.prepare("INSERT INTO marketing_delivery_hold VALUES(1,'complaint',?)").run(Date.now());
  assert.throws(() => control(one, item.id, 'resume'), hasStatus(409));
  assert.equal(status(item.id), 'paused');
});

test('pausing an in-flight message allows its acceptance but resume only sends untouched pending recipients', async () => {
  const item = campaign(one, 2);
  let calls = 0;
  SESv2Client.prototype.send = async () => {
    calls++;
    control(one, item.id, 'pause');
    assert.throws(() => control(one, item.id, 'resume'), hasStatus(409));
    return { MessageId: `fixture-control-${calls}` };
  };
  assert.equal((await processCampaignBatch()).processed, 1);
  assert.equal(status(item.id), 'paused');
  assert.equal((await processCampaignBatch()).processed, 0);
  assert.equal(calls, 1);
  assert.equal(
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM marketing_recipients WHERE campaign_id=? AND status='accepted'",
      )
      .get(item.id).n,
    1,
  );
  SESv2Client.prototype.send = async () => ({ MessageId: `fixture-control-${++calls}` });
  assert.deepEqual(control(one, item.id, 'resume'), { status: 'queued' });
  assert.equal((await processCampaignBatch()).processed, 1);
  assert.equal((await processCampaignBatch()).processed, 0);
  assert.equal(calls, 2);
  assert.equal(status(item.id), 'completed');
  assert.equal(
    db
      .prepare(
        'SELECT COUNT(*) AS n FROM marketing_send_attempts a JOIN marketing_recipients r ON r.id=a.recipient_id WHERE r.campaign_id=?',
      )
      .get(item.id).n,
    2,
  );
  assert.throws(() => control(one, item.id, 'resume'), hasStatus(409));
});

test('pause during worker pacing returns the claim to pending before any provider call', async () => {
  const item = campaign();
  const clockCampaign = campaign();
  const clockFixture = db
    .prepare('SELECT id FROM marketing_recipients WHERE campaign_id=?')
    .get(clockCampaign.id).id;
  db.prepare("UPDATE marketing_campaigns SET status='completed' WHERE id=?").run(clockCampaign.id);
  db.prepare("UPDATE marketing_recipients SET status='accepted' WHERE id=?").run(clockFixture);
  db.prepare("INSERT INTO marketing_send_attempts VALUES(?,?,?,'accepted',NULL)").run(
    clockFixture,
    one.userId,
    Date.now() + 500,
  );
  let calls = 0;
  SESv2Client.prototype.send = async () => {
    calls++;
    return { MessageId: 'fixture-must-not-send' };
  };
  const paused = new Promise((resolve, reject) =>
    setTimeout(() => {
      try {
        control(one, item.id, 'pause');
        resolve();
      } catch (error) {
        reject(error);
      }
    }, 10),
  );
  try {
    assert.equal((await processCampaignBatch()).processed, 0);
    await paused;
    assert.equal(calls, 0);
    assert.equal(status(item.id), 'paused');
    assert.equal(
      db.prepare('SELECT status FROM marketing_recipients WHERE campaign_id=?').get(item.id).status,
      'pending',
    );
    assert.equal(
      db
        .prepare(
          'SELECT COUNT(*) AS n FROM marketing_send_attempts a JOIN marketing_recipients r ON r.id=a.recipient_id WHERE r.campaign_id=?',
        )
        .get(item.id).n,
      0,
    );
  } finally {
    db.prepare('DELETE FROM marketing_send_attempts WHERE recipient_id=?').run(clockFixture);
  }
});

test('a crashed paused claim and an uncertain result require review and cannot be resumed or retried', async () => {
  const interrupted = campaign();
  control(one, interrupted.id, 'pause');
  db.prepare("UPDATE marketing_recipients SET status='processing' WHERE campaign_id=?").run(
    interrupted.id,
  );
  await processCampaignBatch();
  assert.equal(status(interrupted.id), 'needs_review');
  assert.throws(() => control(one, interrupted.id, 'resume'), hasStatus(409));
  const uncertain = campaign();
  let calls = 0;
  SESv2Client.prototype.send = async () => {
    calls++;
    throw new Error('Fixture connection lost');
  };
  await processCampaignBatch();
  assert.equal(status(uncertain.id), 'needs_review');
  for (const action of ['pause', 'resume'])
    assert.throws(() => control(one, uncertain.id, action), hasStatus(409));
  await processCampaignBatch();
  assert.equal(calls, 1);
  // Even a legacy inconsistent paused state cannot bypass uncertain-recipient protection.
  db.prepare("UPDATE marketing_campaigns SET status='paused' WHERE id=?").run(uncertain.id);
  assert.throws(() => control(one, uncertain.id, 'resume'), hasStatus(409));
});

test('queued history keeps the confirmed audience and profiles after edits, opt-out and new imports', () => {
  const item = campaign(one, 2);
  db.prepare('UPDATE marketing_contacts SET consent_at=NULL WHERE id=?').run(item.contactIds[0]);
  db.prepare(
    "UPDATE marketing_contact_profiles SET name='Nombre cambiado',company='Empresa cambiada' WHERE contact_id=?",
  ).run(item.contactIds[1]);
  db.prepare("INSERT INTO marketing_suppressions VALUES(?,'unsubscribe',?)").run(
    item.contacts[1].email,
    new Date().toISOString(),
  );
  importContacts(one, {
    contacts: [{ email: 'unrelated-snapshot@example.test', name: 'Otro', company: 'Otra' }],
    consent: true,
    source: 'Autorización ficticia no perteneciente a esta campaña',
  });
  const review = previewCampaign(one, item.id);
  assert.equal(review.recipients.length, 2);
  for (const contact of item.contacts)
    assert.ok(
      review.recipients.some(
        (row) =>
          row.email === contact.email &&
          row.name === contact.name &&
          row.company === contact.company,
      ),
    );
  assert.throws(() => previewCampaign(admin, item.id), hasStatus(404));
});

test('HTTP campaign controls enforce session, origin and ownership without delivering mail', async () => {
  const item = campaign();
  async function cookie(actor) {
    const response = await (
      await getAuth()
    ).api.signInEmail({ body: { email: actor.email, password: actor.password }, asResponse: true });
    assert.equal(response.status, 200);
    return response.headers
      .getSetCookie()
      .map((value) => value.split(';')[0])
      .join('; ');
  }
  const ownCookie = await cookie(one),
    otherCookie = await cookie(two),
    adminCookie = await cookie(admin);
  const post = (session, origin = process.env.MARKETING_ORIGIN, action = 'pause') =>
    POST(
      new Request(`${process.env.MARKETING_ORIGIN}/api/workspace`, {
        method: 'POST',
        headers: { origin, cookie: session, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'campaign.control', id: item.id, control: action }),
      }),
    );
  assert.equal((await post('', 'https://wrong.example.test')).status, 403);
  assert.equal((await post('')).status, 401);
  assert.equal((await post(otherCookie)).status, 404);
  assert.equal((await post(adminCookie)).status, 404);
  const response = await post(ownCookie);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'paused' });
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal((await post(ownCookie, process.env.MARKETING_ORIGIN, 'retry')).status, 400);
  process.env.MARKETING_SEND_ENABLED = 'false';
  assert.equal((await post(ownCookie, process.env.MARKETING_ORIGIN, 'resume')).status, 503);
  assert.equal(status(item.id), 'paused');
});
