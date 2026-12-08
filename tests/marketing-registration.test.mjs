import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import '../apps/marketing/scripts/register-ts.mjs';

const root = process.cwd();
const directory = mkdtempSync(path.join(tmpdir(), 'codifika-registration-test-'));
process.env.MARKETING_DATA_DIR = path.join(directory, 'staff');
process.env.CODIFIKA_DATA_DIR = path.join(directory, 'business');
process.env.MARKETING_ORIGIN = 'http://127.0.0.1:3097';
process.env.MARKETING_AUTH_SECRET = randomBytes(48).toString('hex');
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
]);
writeFileSync(rosterFile, roster);
process.chdir(path.join(root, 'apps/marketing'));
const { handleRegistration, registrationMessage } =
  await import('../apps/marketing/lib/registration.ts');
const { getAuth, findAdvisor } = await import('../apps/marketing/lib/auth.ts');
const { authDatabase } = await import('../apps/marketing/lib/storage.ts');
const password = randomBytes(24).toString('base64url');
const payload = (email = 'new@example.com') => ({
  name: 'QA Example',
  email,
  password,
  confirmPassword: password,
  website: '',
});
const request = (body, origin = process.env.MARKETING_ORIGIN, type = 'application/json') =>
  new Request(`${process.env.MARKETING_ORIGIN}/api/registro`, {
    method: 'POST',
    headers: { origin, 'content-type': type },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

test('registration creates a hashed identity without authorization, session, or identifier disclosure', async () => {
  const response = await handleRegistration(request(payload(' NEW@example.com ')));
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { message: registrationMessage });
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const db = authDatabase();
  const user = db.prepare('SELECT * FROM user WHERE email=?').get('new@example.com');
  assert.ok(user?.id);
  assert.equal(user.name, 'QA Example');
  assert.equal(Boolean(user.emailVerified), false);
  const account = db.prepare('SELECT password FROM account WHERE userId=?').get(user.id);
  assert.ok(account.password && account.password !== password);
  assert.equal(db.prepare('SELECT count(*) AS n FROM session').get().n, 0);
  assert.equal(findAdvisor(user.email), undefined);
  assert.equal(readFileSync(rosterFile, 'utf8'), roster);
  await assert.rejects(
    (await getAuth()).api.signInEmail({ body: { email: user.email, password } }),
  );
  assert.equal(db.prepare('SELECT count(*) AS n FROM session').get().n, 0);
});

test('duplicate registration returns the same message and preserves account data', async () => {
  const db = authDatabase();
  const before = db
    .prepare('SELECT * FROM account WHERE userId=(SELECT id FROM user WHERE email=?)')
    .get('new@example.com');
  const response = await handleRegistration(
    request({
      ...payload(),
      name: 'Changed Name',
      password: `${password}x`,
      confirmPassword: `${password}x`,
    }),
  );
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { message: registrationMessage });
  assert.equal(
    db.prepare('SELECT name FROM user WHERE email=?').get('new@example.com').name,
    'QA Example',
  );
  assert.deepEqual(db.prepare('SELECT * FROM account WHERE id=?').get(before.id), before);
});

test('administrator identities cannot be self-provisioned and bot submissions create no account', async () => {
  for (const body of [
    payload('admin@example.com'),
    { ...payload('bot@example.com'), website: 'https://example.com' },
  ]) {
    const response = await handleRegistration(request(body));
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { message: registrationMessage });
    assert.equal(
      authDatabase().prepare('SELECT id FROM user WHERE email=?').get(body.email),
      undefined,
    );
  }
});

test('registration rejects forged privileges, invalid input, foreign origin and oversized requests', async () => {
  for (const body of [
    { ...payload(), role: 'admin' },
    { ...payload(), agentId: 'qa-admin' },
    { ...payload(), confirmPassword: 'mismatch' },
    { ...payload(), password: 'short', confirmPassword: 'short' },
    { ...payload(), email: 'invalid' },
    { ...payload(), name: '<script>' },
  ])
    assert.equal((await handleRegistration(request(body))).status, 400);
  assert.equal((await handleRegistration(request(payload(), 'https://example.com'))).status, 403);
  assert.equal((await handleRegistration(request('invalid-json'))).status, 400);
  assert.equal((await handleRegistration(request(payload(), undefined, 'text/plain'))).status, 415);
  assert.equal(
    (await handleRegistration(request({ ...payload(), name: 'x'.repeat(5000) }))).status,
    413,
  );
});

test('registration persists mailbox limits and provides retry guidance without exposing the address', async () => {
  for (let i = 0; i < 3; i++)
    assert.equal(
      (await handleRegistration(request({ ...payload('limited@example.com'), website: 'bot' })))
        .status,
      202,
    );
  const blocked = await handleRegistration(request(payload('limited@example.com')));
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('retry-after'), '900');
  assert.ok(!JSON.stringify(await blocked.json()).includes('limited@example.com'));
  const keys = authDatabase().prepare('SELECT key FROM marketing_registration_limits').all();
  assert.ok(keys.every(({ key }) => key === 'global' || /^[a-f0-9]{64}$/.test(key)));
});

test('the global registration budget cannot be bypassed with different mailboxes', async () => {
  authDatabase().exec('DELETE FROM marketing_registration_limits');
  for (let i = 0; i < 20; i++)
    assert.equal(
      (await handleRegistration(request({ ...payload(`global-${i}@example.com`), website: 'bot' })))
        .status,
      202,
    );
  assert.equal(
    (await handleRegistration(request(payload('global-blocked@example.com')))).status,
    429,
  );
});
