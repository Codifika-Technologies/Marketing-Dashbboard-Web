import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import '../apps/marketing/scripts/register-ts.mjs';

const directory = mkdtempSync(path.join(tmpdir(), 'codifika-profile-test-'));
Object.assign(process.env, {
  MARKETING_DATA_DIR: path.join(directory, 'auth'),
  CODIFIKA_DATA_DIR: path.join(directory, 'business'),
  MARKETING_ORIGIN: 'https://marketing.example.test',
  MARKETING_AUTH_SECRET: randomBytes(48).toString('hex'),
  MARKETING_SEND_ENABLED: 'false',
});
for (const entry of ['auth', 'business']) mkdirSync(path.join(directory, entry));
const roster = [
  {
    email: 'profile@example.test',
    name: 'Original Advisor',
    agentId: 'profile-advisor',
    role: 'advisor',
    enabled: true,
  },
  {
    email: 'other@example.test',
    name: 'Other Advisor',
    agentId: 'other-advisor',
    role: 'advisor',
    enabled: true,
  },
];
const rosterPath = path.join(directory, 'auth/advisors.json');
const originalRoster = JSON.stringify(roster);
writeFileSync(rosterPath, originalRoster);
writeFileSync(path.join(directory, 'business/agents.json'), '[]');
const { getAuth, createMarketingAuth, getActor } = await import('../apps/marketing/lib/auth.ts');
const { handleProfileGet, handleProfilePost } =
  await import('../apps/marketing/lib/profile-actions.ts');
const { readProfile } = await import('../apps/marketing/lib/profile.ts');
const { authDatabase } = await import('../apps/marketing/lib/storage.ts');
const { textEmailHtml } = await import('../apps/marketing/lib/email-content.ts');
const auth = await getAuth();
const password = randomBytes(24).toString('hex'),
  replacement = randomBytes(24).toString('hex');
for (const advisor of roster)
  await createMarketingAuth(true).api.signUpEmail({
    body: { email: advisor.email, name: advisor.name, password },
  });
const cookies = (response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ');
const login = async (email = roster[0].email, value = password) =>
  auth.api.signInEmail({ body: { email, password: value }, asResponse: true });
let cookie = cookies(await login());
const otherCookie = cookies(await login(roster[1].email));
const headers = (value = cookie) => new Headers({ cookie: value });
const request = (input, options = {}) =>
  new Request(process.env.MARKETING_ORIGIN + '/api/perfil', {
    method: 'POST',
    headers: {
      cookie: options.cookie ?? cookie,
      origin: options.origin ?? process.env.MARKETING_ORIGIN,
      'content-type': 'application/json',
    },
    body: JSON.stringify(input),
  });
const profile = {
  name: 'Nombre Editado',
  title: 'Asesora comercial',
  phone: '+52 (55) 1234 5678',
  signature: 'Saludos\nNombre Editado\n<img src=x onerror=alert(1)>',
  avatarTone: 'teal',
};

test('profile defaults are private, session tokens never enter the profile response', async () => {
  const response = await handleProfileGet(
    new Request(process.env.MARKETING_ORIGIN + '/api/perfil', { headers: headers() }),
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const result = await response.json();
  assert.equal(result.profile.name, roster[0].name);
  assert.equal(result.profile.avatarTone, 'blue');
  assert.equal(result.activeSessions, 1);
  assert.deepEqual(Object.keys(result).sort(), ['activeSessions', 'profile']);
  assert(!JSON.stringify(result).includes('token'));
});
test('profile writes require approval, authentication and the configured origin', async () => {
  assert.equal(
    (await handleProfilePost(request({ action: 'save', ...profile }, { cookie: '' }))).status,
    401,
  );
  assert.equal(
    (
      await handleProfilePost(
        request({ action: 'save', ...profile }, { origin: 'https://external.example.test' }),
      )
    ).status,
    403,
  );
  const actor = await getActor(headers());
  authDatabase()
    .prepare('INSERT INTO marketing_account_approvals VALUES(?,?,NULL,?)')
    .run(actor.userId, 'suspended', Date.now());
  assert.equal((await handleProfilePost(request({ action: 'save', ...profile }))).status, 401);
  authDatabase()
    .prepare('DELETE FROM marketing_account_approvals WHERE user_id=?')
    .run(actor.userId);
});
test('an advisor cannot change ownership, email, role or permissions through the profile', async () => {
  for (const extra of [
    { userId: 'other' },
    { email: 'other@example.test' },
    { role: 'admin' },
    { enabled: true },
  ])
    assert.equal(
      (await handleProfilePost(request({ action: 'save', ...profile, ...extra }))).status,
      400,
    );
});
test('profile persists across session reads while legacy access and other users remain unchanged', async () => {
  assert.equal((await handleProfilePost(request({ action: 'save', ...profile }))).status, 200);
  const actor = await getActor(headers());
  assert.equal(actor.name, profile.name);
  assert.equal(actor.email, roster[0].email);
  assert.equal(actor.role, 'advisor');
  assert.equal(actor.agentId, roster[0].agentId);
  assert.deepEqual(readProfile(actor), profile);
  assert.equal(readProfile(await getActor(headers(otherCookie))).name, roster[1].name);
  const { readFileSync } = await import('node:fs');
  assert.equal(readFileSync(rosterPath, 'utf8'), originalRoster);
  const html = textEmailHtml(profile.signature);
  assert(!html.includes('<img'));
  assert(html.includes('&lt;img'));
});
test('malformed, oversized and unexpected profile fields are rejected without replacing saved data', async () => {
  for (const patch of [
    { name: 'A' },
    { title: 'x'.repeat(81) },
    { name: 'A\nB' },
    { phone: 'not-a-phone' },
    { signature: 'x'.repeat(1501) },
    { avatarTone: 'url(https://example.test)' },
  ])
    assert.equal(
      (await handleProfilePost(request({ action: 'save', ...profile, ...patch }))).status,
      400,
    );
  assert.deepEqual(readProfile(await getActor(headers())), profile);
  assert.equal(
    (await handleProfilePost(request({ action: 'save', signature: 'x'.repeat(13000) }))).status,
    413,
  );
});
test('closing other sessions preserves the current user session and other accounts', async () => {
  const secondCookie = cookies(await login());
  const response = await handleProfilePost(request({ action: 'sessions.revokeOthers' }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { updated: true });
  assert(await getActor(headers()));
  assert.equal(await getActor(headers(secondCookie)), null);
  assert(await getActor(headers(otherCookie)));
});
test('invalid current password and mismatched confirmation leave credentials usable', async () => {
  assert.equal(
    (
      await handleProfilePost(
        request({
          action: 'password',
          currentPassword: password,
          newPassword: replacement,
          confirmPassword: 'mismatch',
        }),
      )
    ).status,
    400,
  );
  const response = await handleProfilePost(
    request({
      action: 'password',
      currentPassword: 'incorrect',
      newPassword: replacement,
      confirmPassword: replacement,
    }),
  );
  assert.equal(response.status, 400);
  assert.equal((await login()).status, 200);
});
test('changing password rotates the HttpOnly session cookie, hides tokens and revokes old sessions', async () => {
  const oldCookie = cookie,
    secondCookie = cookies(await login());
  const response = await handleProfilePost(
    request({
      action: 'password',
      currentPassword: password,
      newPassword: replacement,
      confirmPassword: replacement,
    }),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { updated: true });
  assert(response.headers.getSetCookie().some((value) => /httponly/i.test(value)));
  cookie = cookies(response);
  assert(cookie);
  assert(await getActor(headers()));
  assert.equal(await getActor(headers(oldCookie)), null);
  assert.equal(await getActor(headers(secondCookie)), null);
  assert(await getActor(headers(otherCookie)));
  assert.notEqual((await login(roster[0].email, password)).status, 200);
  assert.equal((await login(roster[0].email, replacement)).status, 200);
});
test('security changes have an independent per-user attempt limit', async () => {
  authDatabase().prepare('DELETE FROM marketing_profile_security_limits').run();
  for (let i = 0; i < 5; i++)
    assert.equal(
      (await handleProfilePost(request({ action: 'sessions.revokeOthers' }))).status,
      200,
    );
  const response = await handleProfilePost(request({ action: 'sessions.revokeOthers' }));
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('retry-after'), '60');
});
