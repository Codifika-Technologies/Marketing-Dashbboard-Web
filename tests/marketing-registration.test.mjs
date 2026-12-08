import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import '../apps/marketing/scripts/register-ts.mjs';
const root = process.cwd(),
  directory = mkdtempSync(path.join(tmpdir(), 'codifika-registration-test-'));
Object.assign(process.env, {
  MARKETING_DATA_DIR: path.join(directory, 'staff'),
  CODIFIKA_DATA_DIR: path.join(directory, 'business'),
  MARKETING_ORIGIN: 'https://marketing.example.com',
  MARKETING_AUTH_SECRET: randomBytes(48).toString('hex'),
  MAILGUN_API_KEY: randomBytes(24).toString('hex'),
  MAILGUN_DOMAIN: 'mail.example.com',
  MAILGUN_FROM: 'access@mail.example.com',
  MARKETING_SEND_ENABLED: 'false',
});
mkdirSync(process.env.MARKETING_DATA_DIR);
mkdirSync(process.env.CODIFIKA_DATA_DIR);
const rosterFile = path.join(process.env.MARKETING_DATA_DIR, 'advisors.json');
const roster = JSON.stringify([
  {
    email: 'admin@example.com',
    name: 'QA Admin',
    agentId: 'qa-admin',
    role: 'admin',
    enabled: true,
  },
  {
    email: 'disabled@example.com',
    name: 'QA Disabled',
    agentId: 'qa-disabled',
    role: 'advisor',
    enabled: false,
  },
]);
writeFileSync(rosterFile, roster);
writeFileSync(path.join(process.env.CODIFIKA_DATA_DIR, 'agents.json'), '[]');
process.chdir(path.join(root, 'apps/marketing'));
const deliveries = [];
let mailFails = false;
globalThis.fetch = async (url, options) => {
  assert(String(url).startsWith('https://api.mailgun.net/'), 'Unexpected network call blocked');
  if (mailFails) return new Response('Private provider detail', { status: 503 });
  deliveries.push({ email: options.body.get('to'), text: options.body.get('text') });
  return Response.json({ id: 'isolated-message' });
};
const { handleRegistration, registrationMessage } =
  await import('../apps/marketing/lib/registration.ts');
const { getAuth, getActor, createMarketingAuth } = await import('../apps/marketing/lib/auth.ts');
const { authDatabase } = await import('../apps/marketing/lib/storage.ts');
const { readAccounts, handleAccounts } = await import('../apps/marketing/lib/admin-accounts.ts');
const { accessDatabase, recordRegistration } =
  await import('../apps/marketing/lib/account-access.ts');
const { createLead, dashboard } = await import('../apps/marketing/lib/business.ts');
const { listAgents } = await import('../lib/server/sales.ts');
const payload = (email = 'new@example.com') => ({ name: 'QA Example', email, website: '' });
const request = (body, origin = process.env.MARKETING_ORIGIN, type = 'application/json') =>
  new Request(process.env.MARKETING_ORIGIN + '/api/registro', {
    method: 'POST',
    headers: { origin, 'content-type': type },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const linkFor = (email) => {
  const link = deliveries
    .findLast((delivery) => delivery.email === email)
    ?.text.match(/^https:\/\/\S+$/m)?.[0];
  assert(link, 'Isolated verification message missing');
  return link;
};
const cookies = (response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ');
let advisor, advisorCookie, admin;

test('registration sends a hashed single-use link, without password, identity, authorization or session before confirmation', async () => {
  const response = await handleRegistration(request(payload(' NEW@example.com ')));
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { message: registrationMessage });
  assert.equal(response.headers.get('set-cookie'), null);
  const db = authDatabase();
  assert.equal(db.prepare('SELECT id FROM user WHERE email=?').get('new@example.com'), undefined);
  assert.equal(db.prepare('SELECT count(*) AS n FROM session').get().n, 0);
  const token = new URL(linkFor('new@example.com')).searchParams.get('token');
  assert(
    db
      .prepare('SELECT identifier FROM verification')
      .all()
      .every((row) => !row.identifier.includes(token)),
    'Raw token must not be stored',
  );
  assert.equal(readFileSync(rosterFile, 'utf8'), roster);
});
test('confirmation grants advisor access automatically; consumed links cannot establish another session', async () => {
  const auth = await getAuth(),
    link = linkFor('new@example.com'),
    response = await auth.handler(new Request(link));
  assert.equal(response.status, 302);
  advisorCookie = cookies(response);
  assert(advisorCookie, 'Session missing');
  advisor = await getActor(new Headers({ cookie: advisorCookie }));
  assert.equal(advisor?.role, 'advisor');
  assert(advisor.agentId.startsWith('member-'));
  assert.equal(
    authDatabase().prepare('SELECT count(*) AS n FROM account WHERE userId=?').get(advisor.userId)
      .n,
    0,
  );
  const reused = await auth.handler(new Request(link));
  assert(new URL(reused.headers.get('location')).searchParams.has('error'));
  assert.equal(cookies(reused), '');
});
test('new advisors own private leads without joining public agent routing', () => {
  const receipt = createLead(advisor, {
    name: 'Private contact',
    email: 'contact@example.com',
    message: 'Context for an isolated test lead.',
    consent: 'yes',
  });
  assert(dashboard(advisor).leads.some((lead) => lead.id === receipt.id));
  assert(!listAgents().some((agent) => agent.id === advisor.agentId));
  assert(
    !dashboard({ ...advisor, userId: 'other-user', agentId: 'member-other' }).leads.some(
      (lead) => lead.id === receipt.id,
    ),
  );
  assert.throws(() =>
    createLead(advisor, {
      name: 'Contact',
      email: 'other@example.com',
      message: 'Context for an isolated test lead.',
      consent: 'yes',
      agentId: 'qa-admin',
    }),
  );
});
test('duplicate registrations preserve identity; disabled legacy accounts cannot regain access', async () => {
  assert.equal(
    (await handleRegistration(request({ ...payload(), name: 'Changed Name' }))).status,
    202,
  );
  assert.equal(
    authDatabase().prepare('SELECT name FROM user WHERE email=?').get('new@example.com').name,
    'QA Example',
  );
  const previous = deliveries.length;
  assert.equal((await handleRegistration(request(payload('disabled@example.com')))).status, 202);
  assert.equal(deliveries.length, previous);
});
test('expired links cannot establish a session', async () => {
  await handleRegistration(request(payload('expired@example.com')));
  const link = linkFor('expired@example.com');
  authDatabase()
    .prepare('UPDATE verification SET expiresAt=?')
    .run(Date.now() - 1000);
  const response = await (await getAuth()).handler(new Request(link));
  assert(new URL(response.headers.get('location')).searchParams.has('error'));
  assert.equal(cookies(response), '');
});
test('invalid payloads and forged privileges are rejected and telemetry contains only minimal fields', async () => {
  for (const body of [
    { ...payload(), role: 'admin' },
    { ...payload(), agentId: 'qa-admin' },
    { ...payload(), password: 'must-not-be-stored' },
    { ...payload(), email: 'invalid' },
    { ...payload(), name: '<script>' },
  ])
    assert.equal((await handleRegistration(request(body))).status, 400);
  assert.equal(
    (await handleRegistration(request(payload(), 'https://outside.example'))).status,
    403,
  );
  assert.equal((await handleRegistration(request('invalid-json'))).status, 400);
  assert.equal((await handleRegistration(request(payload(), undefined, 'text/plain'))).status, 415);
  assert.equal(
    (await handleRegistration(request({ ...payload(), name: 'x'.repeat(5000) }))).status,
    413,
  );
  const before = deliveries.length;
  assert.equal(
    (await handleRegistration(request({ ...payload('bot@example.com'), website: 'bot' }))).status,
    202,
  );
  assert.equal(deliveries.length, before);
  const events = accessDatabase().prepare('SELECT * FROM marketing_registration_events').all();
  assert(!JSON.stringify(events).includes('must-not-be-stored'));
  assert(!JSON.stringify(events).includes('<script>'));
});
test('only administrators can list users, pending emails, sessions and registration attempts', async () => {
  await createMarketingAuth(true).api.signUpEmail({
    body: {
      email: 'admin@example.com',
      name: 'QA Admin',
      password: randomBytes(24).toString('base64url'),
    },
  });
  await (
    await getAuth()
  ).api.signInMagicLink({
    headers: { origin: process.env.MARKETING_ORIGIN },
    body: { email: 'admin@example.com' },
  });
  const verified = await (await getAuth()).handler(new Request(linkFor('admin@example.com'))),
    cookie = cookies(verified);
  admin = await getActor(new Headers({ cookie }));
  assert.equal(admin?.role, 'admin');
  const response = await handleAccounts(
    new Request(process.env.MARKETING_ORIGIN + '/api/usuarios', { headers: { cookie } }),
  );
  assert.equal(response.status, 200);
  const snapshot = await response.json();
  assert(
    snapshot.accounts.some(
      (row) => row.email === 'new@example.com' && row.emailVerified && row.activeSessions > 0,
    ),
  );
  assert(
    snapshot.accounts.some((row) => row.email === 'expired@example.com' && !row.emailVerified),
  );
  assert.equal(
    (await handleAccounts(new Request(process.env.MARKETING_ORIGIN + '/api/usuarios'))).status,
    401,
  );
  assert.equal(
    (
      await handleAccounts(
        new Request(process.env.MARKETING_ORIGIN + '/api/usuarios', {
          headers: { cookie: advisorCookie },
        }),
      )
    ).status,
    403,
  );
  assert.throws(() => readAccounts(advisor));
  assert.equal(readAccounts(admin, 'not-found').total, 0);
  assert.throws(() => readAccounts(admin, 'x'.repeat(81)));
});
test('account dates are accurate and expired ISO or numeric sessions are not counted as active', () => {
  const db = authDatabase();
  const snapshot = readAccounts(admin);
  const member = snapshot.accounts.find((row) => row.email === 'new@example.com');
  assert(Math.abs(Date.now() - new Date(member.registeredAt).getTime()) < 60_000);
  const sessions = db
    .prepare('SELECT id,expiresAt FROM session WHERE userId=?')
    .all(advisor.userId);
  assert(sessions.length > 0);
  try {
    for (const expiry of [new Date(Date.now() - 60_000).toISOString(), Date.now() - 60_000]) {
      db.prepare('UPDATE session SET expiresAt=? WHERE userId=?').run(expiry, advisor.userId);
      const expired = readAccounts(admin);
      assert.equal(
        expired.accounts.find((row) => row.email === 'new@example.com').activeSessions,
        0,
      );
      assert.equal(expired.stats.sessions, snapshot.stats.sessions - 1);
    }
  } finally {
    for (const session of sessions)
      db.prepare('UPDATE session SET expiresAt=? WHERE id=?').run(session.expiresAt, session.id);
  }
});

test('failed email delivery is explicit, hides provider details and allows another request', async () => {
  mailFails = true;
  const response = await handleRegistration(request(payload('delivery@example.com')));
  assert.equal(response.status, 503);
  assert(!(await response.text()).includes('Private provider'));
  mailFails = false;
  assert.equal((await handleRegistration(request(payload('delivery@example.com')))).status, 202);
});
test('persistent registration limits and minimal event storage resist request floods', async () => {
  authDatabase().exec('DELETE FROM marketing_registration_limits');
  for (let i = 0; i < 20; i++)
    assert.equal(
      (await handleRegistration(request({ ...payload(`bot-${i}@example.com`), website: 'bot' })))
        .status,
      202,
    );
  const blocked = await handleRegistration(request(payload('blocked@example.com')));
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('retry-after'), '900');
  assert(
    authDatabase()
      .prepare('SELECT key FROM marketing_registration_limits')
      .all()
      .every(({ key }) => key === 'global' || /^[a-f0-9]{64}$/.test(key)),
  );
  recordRegistration('invalid_input', '<unsafe>');
  assert.equal(
    accessDatabase()
      .prepare("SELECT email FROM marketing_registration_events WHERE email='<unsafe>'")
      .get(),
    undefined,
  );
});
