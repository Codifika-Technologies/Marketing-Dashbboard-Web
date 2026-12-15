import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { SESv2Client } from '@aws-sdk/client-sesv2';
import '../apps/marketing/scripts/register-ts.mjs';

const directory = mkdtempSync(path.join(tmpdir(), 'codifika-ses-campaign-test-'));
Object.assign(process.env, {
  MARKETING_DATA_DIR: path.join(directory, 'staff'),
  CODIFIKA_DATA_DIR: path.join(directory, 'business'),
  MARKETING_ORIGIN: 'http://127.0.0.1:3004',
  MARKETING_AUTH_SECRET: randomBytes(48).toString('base64url'),
  MARKETING_EMAIL_PROVIDER: 'ses',
  MARKETING_SEND_ENABLED: 'true',
  AWS_REGION: 'us-east-2',
  AWS_ACCESS_KEY_ID: randomBytes(10).toString('hex').toUpperCase(),
  AWS_SECRET_ACCESS_KEY: randomBytes(30).toString('base64'),
  SES_DOMAIN: 'marketing.codifika.net',
  SES_FEEDBACK_EMAIL: '',
  SES_SENDER_MODE: 'mapped',
  SES_SENDER_MAP: JSON.stringify({ 'one@example.test': 'one@marketing.codifika.net' }),
});
const roster = ['one', 'two'].map((name) => ({
  email: `${name}@example.test`,
  name: `QA ${name}`,
  agentId: `qa-${name}`,
  role: 'advisor',
  enabled: true,
}));
mkdirSync(process.env.MARKETING_DATA_DIR);
mkdirSync(process.env.CODIFIKA_DATA_DIR);
writeFileSync(path.join(process.env.MARKETING_DATA_DIR, 'advisors.json'), JSON.stringify(roster));
const { getAuth, createMarketingAuth } = await import('../apps/marketing/lib/auth.ts');
const { authDatabase } = await import('../apps/marketing/lib/storage.ts');
const { businessDatabase } = await import('../apps/marketing/lib/business.ts');
const {
  importContacts,
  createCampaign,
  previewCampaign,
  enqueueCampaign,
  processCampaignBatch,
  unsubscribe,
} = await import('../apps/marketing/lib/campaigns.ts');
await getAuth();
const actors = [];
for (const row of roster) {
  const result = await createMarketingAuth(true).api.signUpEmail({
    body: { email: row.email, name: row.name, password: randomBytes(24).toString('base64url') },
  });
  actors.push({ ...row, userId: result.user.id });
}
const [one, two] = actors;
process.env.MARKETING_ORIGIN = 'https://marketing.example.test';

function draft(actor, recipients, source = false) {
  importContacts(actor, {
    emails: recipients,
    ...(source ? { consent: true, source: 'Permiso ficticio registrado para QA aislada' } : {}),
  });
  return createCampaign(actor, {
    name: 'SES QA',
    subject: 'Prueba de campaña SES',
    body: 'Contenido ficticio de una prueba automatizada sin envío a Internet.',
  });
}

function enqueue(actor, campaign) {
  const preview = previewCampaign(actor, campaign.id);
  enqueueCampaign(actor, {
    id: campaign.id,
    revision: preview.revision,
    publish: true,
    recipientCount: preview.recipients.length,
  });
  return preview;
}

test('SES campaign worker enforces consent, ownership, sender mapping and one acceptance per recipient', async () => {
  const first = draft(one, ['pending@example.test']);
  assert.equal(previewCampaign(one, first.id).recipients.length, 0);
  assert.throws(() => previewCampaign(two, first.id));
  const other = draft(two, ['other-recipient@example.test'], true);
  assert.equal(previewCampaign(two, other.id).ready, false);
  assert.throws(
    () => enqueue(two, other),
    (error) => error.status === 503,
  );
  const campaign = draft(one, ['authorized@example.test'], true);
  const preview = enqueue(one, campaign);
  assert.deepEqual(
    preview.recipients.map((recipient) => recipient.email),
    ['authorized@example.test'],
  );
  const db = businessDatabase();
  const token = db
    .prepare('SELECT token FROM marketing_recipients WHERE campaign_id=?')
    .get(campaign.id).token;
  const original = SESv2Client.prototype.send;
  let calls = 0;
  SESv2Client.prototype.send = async function (command) {
    calls++;
    assert.deepEqual(command.input.Destination.ToAddresses, ['authorized@example.test']);
    assert.match(command.input.FromEmailAddress, /<one@marketing\.codifika\.net>$/);
    return { MessageId: 'fixture-accepted-ses' };
  };
  try {
    assert.equal((await processCampaignBatch()).processed, 1);
    assert.equal((await processCampaignBatch()).processed, 0);
    assert.equal(calls, 1);
    const recipient = db
      .prepare('SELECT status,provider_id FROM marketing_recipients WHERE campaign_id=?')
      .get(campaign.id);
    assert.deepEqual({ ...recipient }, { status: 'accepted', provider_id: 'fixture-accepted-ses' });
    assert.equal(unsubscribe(token), true);
    assert.equal(previewCampaign(one, first.id).recipients.length, 0);
  } finally {
    SESv2Client.prototype.send = original;
  }
});

test('an uncertain SES campaign is paused for review and is never resent automatically', async () => {
  const campaign = draft(one, ['uncertain@example.test'], true);
  enqueue(one, campaign);
  const original = SESv2Client.prototype.send;
  let calls = 0;
  SESv2Client.prototype.send = async function () {
    calls++;
    throw new Error('Fixture connection lost after acceptance');
  };
  try {
    await processCampaignBatch();
    await processCampaignBatch();
    assert.equal(calls, 1);
    const db = businessDatabase();
    assert.equal(
      db.prepare('SELECT status FROM marketing_campaigns WHERE id=?').get(campaign.id).status,
      'needs_review',
    );
    assert.equal(
      db.prepare('SELECT status FROM marketing_recipients WHERE campaign_id=?').get(campaign.id)
        .status,
      'unknown',
    );
    assert.equal(
      authDatabase().prepare('SELECT email FROM user WHERE id=?').get(one.userId).email,
      one.email,
    );
  } finally {
    SESv2Client.prototype.send = original;
  }
});

test('worker defers exhausted advisors, serves another advisor and respects persisted global pacing', async () => {
  Object.assign(process.env, {
    MARKETING_ADVISOR_DAILY_LIMIT: '2',
    MARKETING_GLOBAL_DAILY_LIMIT: '4',
    MARKETING_SEND_RATE_PER_SECOND: '1',
    SES_SENDER_MAP: JSON.stringify({
      'one@example.test': 'one@marketing.codifika.net',
      'two@example.test': 'two@marketing.codifika.net',
    }),
  });
  const blocked = draft(one, ['quota-wait@example.test'], true);
  enqueue(one, blocked);
  const available = draft(two, ['quota-other@example.test'], true);
  enqueue(two, available);
  const original = SESv2Client.prototype.send,
    timestamps = [];
  SESv2Client.prototype.send = async function (command) {
    timestamps.push(Date.now());
    assert.match(command.input.FromEmailAddress, /<two@marketing\.codifika\.net>$/);
    assert.ok(command.input.EmailTags.find((tag) => tag.Name === 'recipient'));
    return { MessageId: `fixture-quota-${timestamps.length}` };
  };
  try {
    assert.equal((await processCampaignBatch()).processed, 2);
    assert.equal((await processCampaignBatch()).processed, 0);
    assert.equal(timestamps.length, 2);
    assert.ok(timestamps[1] - timestamps[0] >= 950);
    const db = businessDatabase();
    assert.ok(
      db
        .prepare("SELECT id FROM marketing_recipients WHERE campaign_id=? AND status='pending'")
        .get(blocked.id),
    );
    assert.equal(
      db
        .prepare(
          "SELECT COUNT(*) AS count FROM marketing_recipients WHERE campaign_id=? AND status='failed'",
        )
        .get(blocked.id).count,
      0,
    );
    db.prepare("INSERT INTO marketing_delivery_hold VALUES(1,'complaint',?)").run(Date.now());
    process.env.MARKETING_GLOBAL_DAILY_LIMIT = '5';
    assert.equal((await processCampaignBatch()).processed, 0);
    assert.equal(timestamps.length, 2);
  } finally {
    SESv2Client.prototype.send = original;
  }
});
