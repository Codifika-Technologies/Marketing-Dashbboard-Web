import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import '../apps/marketing/scripts/register-ts.mjs';
const root = process.cwd(),
  directory = mkdtempSync(path.join(tmpdir(), 'codifika-approval-'));
Object.assign(process.env, {
  MARKETING_DATA_DIR: path.join(directory, 'staff'),
  CODIFIKA_DATA_DIR: path.join(directory, 'business'),
  MARKETING_ORIGIN: 'https://marketing.example.com',
  MARKETING_AUTH_SECRET: randomBytes(48).toString('hex'),
  MARKETING_SEND_ENABLED: 'false',
});
delete process.env.MAILGUN_API_KEY;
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
globalThis.fetch = async () => {
  throw new Error('Unexpected network request');
};
const { handleRegistration, registrationMessage, rateRegistrationAttempt } =
  await import('../apps/marketing/lib/registration.ts');
const { getAuth, getActor, environment } = await import('../apps/marketing/lib/auth.ts');
const { authDatabase } = await import('../apps/marketing/lib/storage.ts');
const { readAccounts, reviewAccount, handleAccountReview } =
  await import('../apps/marketing/lib/admin-accounts.ts');
const { accessDatabase, recordRegistration } =
  await import('../apps/marketing/lib/account-access.ts');
const { createLead, dashboard } = await import('../apps/marketing/lib/business.ts');
const { listAgents } = await import('../lib/server/sales.ts');
const password = randomBytes(24).toString('hex');
const payload = (email = 'new@example.com') => ({
  name: 'QA Example',
  email,
  password,
  confirmPassword: password,
  website: '',
});
const request = (body, origin = process.env.MARKETING_ORIGIN) =>
  new Request(process.env.MARKETING_ORIGIN + '/api/registro', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const cookies = (r) =>
  r.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
const login = async (email, pwd = password) =>
  (await getAuth()).api.signInEmail({ body: { email, password: pwd }, asResponse: true });
let admin, adminCookie, advisor, advisorCookie, newId;

test('private production admin setup needs no Mailgun and never replaces a password', async () => {
  assert.equal(environment().configured, true);
  await getAuth();
  const run = (email) =>
    spawnSync(
      process.execPath,
      [path.join(root, 'apps/marketing/scripts/set-admin-password.mjs')],
      { input: JSON.stringify({ email, password }), env: process.env, encoding: 'utf8' },
    );
  const made = run('admin@example.com');
  assert.equal(made.status, 0, made.stderr);
  assert(!made.stdout.includes(password));
  assert.equal(run('admin@example.com').status, 1);
  assert.equal(run('outsider@example.com').status, 1);
  const response = await login('admin@example.com');
  assert.equal(response.status, 200);
  adminCookie = cookies(response);
  admin = await getActor(new Headers({ cookie: adminCookie }));
  assert.equal(admin.role, 'admin');
});
test('registration hashes password and starts pending without email or session', async () => {
  const response = await handleRegistration(request(payload(' NEW@example.com ')));
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { message: registrationMessage });
  assert.equal(response.headers.get('set-cookie'), null);
  const db = authDatabase(),
    user = db.prepare('SELECT id,emailVerified FROM user WHERE email=?').get('new@example.com');
  newId = user.id;
  assert.equal(user.emailVerified, 0);
  const credential = db.prepare('SELECT password FROM account WHERE userId=?').get(newId);
  assert(credential.password && credential.password !== password);
  assert.equal(readAccounts(admin).accounts.find((a) => a.id === newId).accessStatus, 'pending');
  assert.equal(readAccounts(admin).stats.pending, 1);
  assert.equal(readFileSync(rosterFile, 'utf8'), roster);
});
test('pending login is blocked after password verification without creating a session', async () => {
  assert.equal((await login('new@example.com', 'wrong-password-value')).status, 401);
  const pending = await login('new@example.com');
  assert.equal(pending.status, 403);
  assert.equal(cookies(pending), '');
  assert.equal(
    authDatabase().prepare('SELECT count(*) AS n FROM session WHERE userId=?').get(newId).n,
    0,
  );
});
test('registration cannot take over administrators, disabled accounts or duplicate passwords', async () => {
  for (const email of ['admin@example.com', 'disabled@example.com', 'new@example.com']) {
    const response = await handleRegistration(
      request({
        ...payload(email),
        name: 'Changed',
        password: 'replacement-password',
        confirmPassword: 'replacement-password',
      }),
    );
    assert.equal(response.status, 202);
  }
  assert.equal((await login('new@example.com', 'replacement-password')).status, 401);
  assert.equal((await login('admin@example.com')).status, 200);
  assert.equal(
    authDatabase().prepare('SELECT id FROM user WHERE email=?').get('disabled@example.com'),
    undefined,
  );
  assert.equal(
    authDatabase().prepare('SELECT name FROM user WHERE id=?').get(newId).name,
    'QA Example',
  );
});
test('admin approval enforces authorization and origin then enables a private advisor workspace', async () => {
  assert.throws(
    () => reviewAccount({ ...admin, role: 'advisor' }, { userId: newId, action: 'approve' }),
    (e) => e.status === 403,
  );
  assert.throws(
    () => reviewAccount(admin, { userId: admin.userId, action: 'suspend' }),
    (e) => e.status === 403,
  );
  assert.throws(
    () => reviewAccount(admin, { userId: newId, action: 'approve', role: 'admin' }),
    (e) => e.status === 400,
  );
  const post = (cookie, origin = process.env.MARKETING_ORIGIN) =>
    new Request(process.env.MARKETING_ORIGIN + '/api/usuarios', {
      method: 'POST',
      headers: { origin, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ userId: newId, action: 'approve' }),
    });
  assert.equal((await handleAccountReview(post(''))).status, 401);
  assert.equal((await handleAccountReview(post(adminCookie, 'https://evil.example'))).status, 403);
  assert.equal((await handleAccountReview(post(adminCookie))).status, 200);
  const signed = await login('new@example.com');
  assert.equal(signed.status, 200);
  advisorCookie = cookies(signed);
  advisor = await getActor(new Headers({ cookie: advisorCookie }));
  assert.equal(advisor.role, 'advisor');
  assert(advisor.agentId.startsWith('member-'));
  assert.equal((await handleAccountReview(post(advisorCookie))).status, 403);
  const lead = createLead(advisor, {
    name: 'Private contact',
    email: 'contact@example.com',
    message: 'An isolated request for this advisor.',
    consent: 'yes',
  });
  assert(dashboard(advisor).leads.some((r) => r.id === lead.id));
  assert(!listAgents().some((a) => a.id === advisor.agentId));
  assert(
    !dashboard({ ...advisor, userId: 'other', agentId: 'member-other' }).leads.some(
      (r) => r.id === lead.id,
    ),
  );
  assert.equal(
    authDatabase().prepare('SELECT emailVerified FROM user WHERE id=?').get(newId).emailVerified,
    0,
  );
});
test('suspension and rejection revoke existing sessions immediately and produce audit records', async () => {
  reviewAccount(admin, { userId: newId, action: 'suspend' });
  assert.equal(await getActor(new Headers({ cookie: advisorCookie })), null);
  assert.equal((await login('new@example.com')).status, 403);
  reviewAccount(admin, { userId: newId, action: 'approve' });
  assert.equal((await login('new@example.com')).status, 200);
  reviewAccount(admin, { userId: newId, action: 'reject' });
  assert.equal((await login('new@example.com')).status, 403);
  assert.equal(
    authDatabase().prepare('SELECT count(*) AS n FROM session WHERE userId=?').get(newId).n,
    0,
  );
  assert(
    accessDatabase()
      .prepare('SELECT count(*) AS n FROM marketing_account_reviews WHERE user_id=?')
      .get(newId).n >= 4,
  );
});
test('legacy verified public users still need approval and a password', async () => {
  assert.equal((await handleRegistration(request(payload('legacy@example.com')))).status, 202);
  const db = accessDatabase(),
    old = db.prepare('SELECT id FROM user WHERE email=?').get('legacy@example.com');
  db.prepare('UPDATE user SET emailVerified=1 WHERE id=?').run(old.id);
  db.prepare('DELETE FROM marketing_account_approvals WHERE user_id=?').run(old.id);
  assert.equal((await login('legacy@example.com')).status, 403);
  db.prepare('DELETE FROM account WHERE userId=?').run(old.id);
  assert.throws(
    () => reviewAccount(admin, { userId: old.id, action: 'approve' }),
    (e) => e.status === 409,
  );
  assert.equal(readAccounts(admin).accounts.find((a) => a.id === old.id).canReview, false);
});
test('registration rejects forged roles, invalid passwords, cross origin, oversized payloads and bots', async () => {
  for (const body of [
    { ...payload(), password: 'short', confirmPassword: 'short' },
    { ...payload(), confirmPassword: 'mismatch' },
    { ...payload(), role: 'admin' },
    { ...payload(), name: '<script>' },
  ])
    assert.equal((await handleRegistration(request(body))).status, 400);
  assert.equal((await handleRegistration(request(payload(), 'https://evil.example'))).status, 403);
  assert.equal(
    (await handleRegistration(request({ ...payload(), name: 'x'.repeat(5000) }))).status,
    413,
  );
  assert.equal(
    (await handleRegistration(request({ ...payload('bot@example.com'), website: 'bot' }))).status,
    202,
  );
  assert.equal(
    authDatabase().prepare('SELECT id FROM user WHERE email=?').get('bot@example.com'),
    undefined,
  );
});
test('directory is admin only, searchable, accurate and free of secrets', () => {
  assert.throws(
    () => readAccounts(advisor),
    (e) => e.status === 403,
  );
  assert.throws(
    () => readAccounts(admin, '', 0),
    (e) => e.status === 400,
  );
  const snapshot = readAccounts(admin, 'new@example.com');
  assert.equal(snapshot.total, 1);
  assert.equal(snapshot.accounts[0].accessStatus, 'rejected');
  assert(Math.abs(Date.parse(snapshot.accounts[0].registeredAt) - Date.now()) < 60000);
  assert(!JSON.stringify(snapshot).includes(password));
  assert(!JSON.stringify(snapshot).includes(adminCookie));
});
test('persistent limits and minimal event retention bound registration abuse', () => {
  for (let i = 0; i < 3; i++) rateRegistrationAttempt('limit@example.com');
  assert.throws(
    () => rateRegistrationAttempt('limit@example.com'),
    (e) => e.status === 429,
  );
  for (let i = 0; i < 5005; i++) recordRegistration('invalid_input');
  assert.equal(
    accessDatabase().prepare('SELECT count(*) AS n FROM marketing_registration_events').get().n,
    5000,
  );
  assert.deepEqual(
    accessDatabase()
      .prepare('PRAGMA table_info(marketing_registration_events)')
      .all()
      .map((r) => r.name),
    ['id', 'email', 'outcome', 'created_at'],
  );
});
