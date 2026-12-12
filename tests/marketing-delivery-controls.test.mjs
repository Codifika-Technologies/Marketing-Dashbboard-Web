import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID, randomBytes, generateKeyPairSync, sign } from 'node:crypto';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import '../apps/marketing/scripts/register-ts.mjs';

const root = process.cwd();
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => {
  throw new Error('Unmocked network is forbidden in delivery tests');
};
after(() => {
  globalThis.fetch = originalFetch;
});
const directory = mkdtempSync(path.join(tmpdir(), 'codifika-delivery-controls-'));
Object.assign(process.env, {
  CODIFIKA_DATA_DIR: path.join(directory, 'business'),
  MARKETING_DATA_DIR: path.join(directory, 'auth'),
  MARKETING_ORIGIN: 'https://marketing.example.test',
  MARKETING_AUTH_SECRET: randomBytes(48).toString('base64url'),
  MARKETING_SEND_ENABLED: 'false',
  SES_SNS_TOPIC_ARN: 'arn:aws:sns:us-east-2:123456789012:ses-feedback',
});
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
const { businessDatabase, fingerprint } = await import('../apps/marketing/lib/business.ts');
const {
  deliveryPolicy,
  deliveryBudget,
  reserveDelivery,
  finishDelivery,
  nextDeliveryDelay,
  evaluateDeliveryHealth,
} = await import('../apps/marketing/lib/delivery-budget.ts');
const { verifySns, confirmSnsSubscription } = await import('../apps/marketing/lib/sns.ts');
const { applySesNotification } = await import('../apps/marketing/lib/ses-events.ts');
const { unsubscribe, importContacts } = await import('../apps/marketing/lib/campaigns.ts');
const { POST: unsubscribePost } = await import('../apps/marketing/app/api/baja/route.ts');
const { POST: webhookPost } = await import('../apps/marketing/app/api/ses/webhook/route.ts');
const db = businessDatabase(),
  epoch = Date.now();
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
function fixture(owner = 'one', email = `${randomUUID()}@example.test`, status = 'accepted') {
  const campaign = randomUUID(),
    contact = randomUUID(),
    id = randomUUID(),
    token = randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO marketing_contacts VALUES(?,?,?,?,?,?)').run(
    contact,
    owner,
    email,
    'Isolated QA permission',
    new Date().toISOString(),
    new Date().toISOString(),
  );
  db.prepare('INSERT INTO marketing_campaigns VALUES(?,?,?,?,?,?,?)').run(
    campaign,
    owner,
    'QA campaign',
    'QA subject',
    'QA automated test message',
    'queued',
    new Date().toISOString(),
  );
  db.prepare('INSERT INTO marketing_recipients VALUES(?,?,?,?,?,?,?,?,?)').run(
    id,
    campaign,
    contact,
    email,
    status,
    fingerprint(token),
    token,
    status === 'processing' ? null : `ses-${id}`,
    null,
  );
  return { id, owner, email, campaign, contact, token };
}
function reset() {
  db.exec(
    'DELETE FROM marketing_delivery_hold; DELETE FROM marketing_recipient_delivery; DELETE FROM marketing_send_attempts; DELETE FROM marketing_ses_events; DELETE FROM marketing_suppressions',
  );
  Object.assign(process.env, {
    MARKETING_ADVISOR_DAILY_LIMIT: '300',
    MARKETING_GLOBAL_DAILY_LIMIT: '3000',
    MARKETING_SEND_RATE_PER_SECOND: '1',
  });
}
function event(row, kind = 'Delivery', details = {}) {
  return {
    eventType: kind,
    mail: {
      messageId: `ses-${row.id}`,
      sendingAccountId: '123456789012',
      destination: [row.email],
      tags: { campaign: [row.campaign], recipient: [row.id] },
    },
    ...details,
  };
}
function envelope(payload, version = '2', extra = {}) {
  const input = {
    Type: 'Notification',
    MessageId: randomUUID(),
    Message: JSON.stringify(payload),
    TopicArn: process.env.SES_SNS_TOPIC_ARN,
    Timestamp: new Date().toISOString(),
    SignatureVersion: version,
    SigningCertURL: 'https://sns.us-east-2.amazonaws.com/SimpleNotificationService-test.pem',
    ...extra,
  };
  const fields =
    input.Type === 'Notification'
      ? [
          'Message',
          'MessageId',
          ...(input.Subject === undefined ? [] : ['Subject']),
          'Timestamp',
          'TopicArn',
          'Type',
        ]
      : ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'];
  input.Signature = sign(
    version === '2' ? 'RSA-SHA256' : 'RSA-SHA1',
    Buffer.from(fields.map((key) => `${key}\n${input[key]}\n`).join('')),
    privateKey,
  ).toString('base64');
  return input;
}
async function receive(payload) {
  return applySesNotification(await verifySns(envelope(payload), async () => publicKey));
}

test('rolling quotas persist uncertainty, pacing and personal consumption without exposing colleagues', () => {
  reset();
  Object.assign(process.env, {
    MARKETING_ADVISOR_DAILY_LIMIT: '1',
    MARKETING_GLOBAL_DAILY_LIMIT: '2',
  });
  const a = fixture('one'),
    b = fixture('one'),
    c = fixture('two'),
    d = fixture('three');
  assert.equal(reserveDelivery(a.id, a.owner, epoch), null);
  finishDelivery(a.id, 'unknown');
  assert.equal(reserveDelivery(b.id, b.owner, epoch + 1000), 'advisor');
  assert.equal(reserveDelivery(c.id, c.owner, epoch + 500), 'rate');
  assert.equal(nextDeliveryDelay(epoch + 500), 500);
  assert.equal(reserveDelivery(c.id, c.owner, epoch + 1000), null);
  assert.equal(reserveDelivery(d.id, d.owner, epoch + 2000), 'global');
  const own = deliveryBudget('one', epoch + 2000);
  assert.equal(own.used, 1);
  assert.equal('total' in own, false);
  assert.equal(own.retryAt, new Date(epoch + 86400000).toISOString());
  assert.equal(reserveDelivery(b.id, b.owner, epoch + 86400000), null);
  assert.equal(reserveDelivery(a.id, a.owner, epoch + 2 * 86400000), 'duplicate');
  for (const [key, value] of [
    ['MARKETING_GLOBAL_DAILY_LIMIT', '50001'],
    ['MARKETING_SEND_RATE_PER_SECOND', '15'],
    ['MARKETING_ADVISOR_DAILY_LIMIT', '0'],
  ]) {
    const saved = process.env[key];
    process.env[key] = value;
    assert.equal(deliveryPolicy(), null);
    assert.equal(reserveDelivery(d.id, d.owner, epoch + 3 * 86400000), 'configuration');
    process.env[key] = saved;
  }
});

test('two processes cannot reserve the last shared slot concurrently', async () => {
  reset();
  Object.assign(process.env, {
    MARKETING_ADVISOR_DAILY_LIMIT: '1',
    MARKETING_GLOBAL_DAILY_LIMIT: '1',
  });
  const rows = [fixture('race-one'), fixture('race-two')];
  const code = `import './apps/marketing/scripts/register-ts.mjs'; const {reserveDelivery}=await import('./apps/marketing/lib/delivery-budget.ts'); console.log(JSON.stringify(reserveDelivery(process.argv[1],process.argv[2],Date.now())));`;
  const results = await Promise.all(
    rows.map(
      (row) =>
        new Promise((resolve, reject) => {
          const child = spawn(
            process.execPath,
            ['--input-type=module', '-e', code, row.id, row.owner],
            { cwd: root, env: { ...process.env }, windowsHide: true },
          );
          let out = '',
            err = '';
          child.stdout.on('data', (s) => (out += s));
          child.stderr.on('data', (s) => (err += s));
          child.on('error', reject);
          child.on('exit', (status) =>
            status === 0 ? resolve(JSON.parse(out.trim())) : reject(new Error(err)),
          );
        }),
    ),
  );
  assert.equal(results.filter((v) => v === null).length, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM marketing_send_attempts').get().count, 1);
});

test('SNS verifies RSA versions 1 and 2; tampering, stale dates, wrong topics and SSRF are rejected', async () => {
  reset();
  const row = fixture();
  for (const version of ['1', '2'])
    assert.equal(
      (
        await verifySns(
          envelope(event(row), version, { Subject: 'SES events' }),
          async () => publicKey,
        )
      ).Type,
      'Notification',
    );
  const good = envelope(event(row));
  await assert.rejects(
    () => verifySns({ ...good, Message: '{}' }, async () => publicKey),
    (e) => e.status === 403,
  );
  for (const change of [
    { TopicArn: 'arn:aws:sns:us-east-2:123456789012:other' },
    { Timestamp: new Date(Date.now() + 600000).toISOString() },
    { Timestamp: new Date(Date.now() - 31 * 86400000).toISOString() },
    ...[
      'http://sns.us-east-2.amazonaws.com/SimpleNotificationService-a.pem',
      'https://sns.us-east-2.amazonaws.com.attacker.test/SimpleNotificationService-a.pem',
      'https://127.0.0.1/a.pem',
      'https://sns.us-east-2.amazonaws.com/a.pem',
      'https://sns.us-east-2.amazonaws.com/SimpleNotificationService-a.pem?redirect=x',
    ].map((SigningCertURL) => ({ SigningCertURL })),
  ]) {
    let loads = 0;
    await assert.rejects(() =>
      verifySns({ ...good, ...change }, async () => {
        loads++;
        return publicKey;
      }),
    );
    assert.equal(loads, 0);
  }
  const confirm = envelope({}, '2', {
    Type: 'SubscriptionConfirmation',
    SubscribeURL: 'https://attacker.test',
    Token: 'fixture',
  });
  const verified = await verifySns(confirm, async () => publicKey);
  await assert.rejects(
    () => confirmSnsSubscription(verified),
    (e) => e.status === 409,
  );
});

test('subscription confirmation requires explicit enablement, a verified envelope and exact AWS action/topic/token', async () => {
  const subscribe = new URL('https://sns.us-east-2.amazonaws.com/');
  subscribe.search = new URLSearchParams({
    Action: 'ConfirmSubscription',
    TopicArn: process.env.SES_SNS_TOPIC_ARN,
    Token: 'fixture-token',
  }).toString();
  const verified = await verifySns(
    envelope({}, '2', {
      Type: 'SubscriptionConfirmation',
      SubscribeURL: subscribe.href,
      Token: 'fixture-token',
    }),
    async () => publicKey,
  );
  let calls = 0;
  const transport = async (url, options) => {
    calls++;
    assert.equal(url, subscribe.href);
    assert.equal(options.redirect, 'error');
    return new Response('fixture');
  };
  try {
    process.env.SES_SNS_AUTO_CONFIRM = 'false';
    await assert.rejects(
      () => confirmSnsSubscription(verified, transport),
      (e) => e.status === 409,
    );
    process.env.SES_SNS_AUTO_CONFIRM = 'true';
    for (const SubscribeURL of [
      'https://127.0.0.1/',
      subscribe.href + '&Action=Other',
      subscribe.href.replace('fixture-token', 'different'),
      subscribe.href.replace(
        'sns.us-east-2.amazonaws.com',
        'sns.us-east-2.amazonaws.com.attacker.test',
      ),
    ])
      await assert.rejects(
        () => confirmSnsSubscription({ ...verified, SubscribeURL }, transport),
        (e) => e.status === 403,
      );
    assert.equal(calls, 0);
    await confirmSnsSubscription(verified, transport);
    assert.equal(calls, 1);
  } finally {
    process.env.SES_SNS_AUTO_CONFIRM = 'false';
  }
});

test('signed feedback is idempotent, matches app sends, handles HTTP races and cannot downgrade complaints', async () => {
  reset();
  const row = fixture('one', undefined, 'processing');
  reserveDelivery(row.id, row.owner, epoch);
  const bounce = event(row, 'Bounce', {
    bounce: { bounceType: 'Transient', bouncedRecipients: [{ emailAddress: row.email }] },
  });
  const signed = await verifySns(envelope(bounce), async () => publicKey);
  assert.equal(applySesNotification(signed).applied, true);
  assert.equal(applySesNotification(signed).duplicate, true);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM marketing_suppressions').get().count, 0);
  assert.throws(
    () => applySesNotification({ ...signed, Message: JSON.stringify(event(row)) }),
    (e) => e.status === 409,
  );
  await receive(event(row));
  assert.equal(
    db.prepare('SELECT state FROM marketing_recipient_delivery WHERE recipient_id=?').get(row.id)
      .state,
    'delivered',
  );
  await receive(
    event(row, 'Complaint', { complaint: { complainedRecipients: [{ emailAddress: row.email }] } }),
  );
  await receive(event(row));
  assert.equal(
    db.prepare('SELECT state FROM marketing_recipient_delivery WHERE recipient_id=?').get(row.id)
      .state,
    'complained',
  );
  assert.equal(deliveryBudget('one').reason, 'review');
  assert.ok(db.prepare('SELECT email FROM marketing_suppressions WHERE email=?').get(row.email));
  const unknown = fixture('other');
  await receive(
    event(unknown, 'Complaint', {
      complaint: { complainedRecipients: [{ emailAddress: unknown.email }] },
    }),
  );
  assert.equal(
    db.prepare('SELECT email FROM marketing_suppressions WHERE email=?').get(unknown.email),
    undefined,
  );
  await assert.rejects(
    () =>
      receive({ ...event(row), mail: { ...event(row).mail, sendingAccountId: '999999999999' } }),
    (e) => e.status === 400,
  );
});

test('permanent bounces suppress queued copies globally and hold at 2% after 50 attempts', async () => {
  reset();
  const row = fixture(),
    queued = fixture('another', row.email, 'pending');
  for (let i = 0; i < 50; i++) {
    const r = i ? fixture(`other-${i}`) : row;
    assert.equal(reserveDelivery(r.id, r.owner, epoch + i * 1000), null);
    finishDelivery(r.id, 'accepted', `ses-${r.id}`);
  }
  await receive(
    event(row, 'Bounce', {
      bounce: { bounceType: 'Permanent', bouncedRecipients: [{ emailAddress: row.email }] },
    }),
  );
  assert.equal(
    db.prepare('SELECT status FROM marketing_recipients WHERE id=?').get(queued.id).status,
    'suppressed',
  );
  evaluateDeliveryHealth(epoch + 50000);
  assert.equal(deliveryBudget('one', epoch + 50000).reason, 'review');
  assert.equal(
    db.prepare('SELECT reason FROM marketing_delivery_hold').get().reason,
    'bounce-rate',
  );
});

test('unsubscribe blocks all advisors, survives reimport and supports manual POST and one-click without enumeration', async () => {
  reset();
  const row = fixture(),
    queued = fixture('two', row.email, 'pending');
  assert.equal(unsubscribe('bad-token'), false);
  const response = await unsubscribePost(
    new Request(`https://marketing.example.test/api/baja?token=${row.token}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'List-Unsubscribe=One-Click',
    }),
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(unsubscribe(row.token), true);
  assert.equal(
    db.prepare('SELECT status FROM marketing_recipients WHERE id=?').get(queued.id).status,
    'suppressed',
  );
  importContacts(
    { userId: 'one' },
    {
      emails: [row.email],
      consent: true,
      source: 'QA reimport cannot restore a suppressed contact',
    },
  );
  assert.ok(db.prepare('SELECT email FROM marketing_suppressions WHERE email=?').get(row.email));
  const invalid = await unsubscribePost(
    new Request('https://marketing.example.test/api/baja', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'token=bad&List-Unsubscribe=One-Click',
    }),
  );
  assert.equal(invalid.status, 200);
  const manual = await unsubscribePost(
    new Request('https://marketing.example.test/api/baja', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `token=${row.token}`,
    }),
  );
  assert.equal(manual.status, 303);
});

test('HTTP SNS receiver stays disabled without a topic and rejects malformed or oversized bodies before certificate retrieval', async () => {
  const topic = process.env.SES_SNS_TOPIC_ARN;
  delete process.env.SES_SNS_TOPIC_ARN;
  assert.equal(
    (
      await webhookPost(
        new Request('https://example.test/api/ses/webhook', { method: 'POST', body: '{}' }),
      )
    ).status,
    503,
  );
  process.env.SES_SNS_TOPIC_ARN = topic;
  assert.equal(
    (
      await webhookPost(
        new Request('https://example.test/api/ses/webhook', {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain' },
          body: '[',
        }),
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await webhookPost(
        new Request('https://example.test/api/ses/webhook', {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain' },
          body: 'x'.repeat(400001),
        }),
      )
    ).status,
    413,
  );
});
