import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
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
const directory = mkdtempSync(path.join(tmpdir(), 'codifika-campaign-management-'));
Object.assign(process.env, {
  MARKETING_DATA_DIR: path.join(directory, 'auth'),
  CODIFIKA_DATA_DIR: path.join(directory, 'business'),
  MARKETING_ORIGIN: 'https://marketing.example.test',
  MARKETING_AUTH_SECRET: randomBytes(48).toString('hex'),
  MARKETING_SEND_ENABLED: 'false',
});
for (const item of ['auth', 'business']) mkdirSync(path.join(directory, item));
const roster = ['one', 'two', 'admin'].map((name) => ({
  email: `${name}@example.test`,
  name: `QA ${name}`,
  agentId: `qa-${name}`,
  role: name === 'admin' ? 'admin' : 'advisor',
  enabled: true,
}));
writeFileSync(path.join(directory, 'auth/advisors.json'), JSON.stringify(roster));
writeFileSync(path.join(directory, 'business/agents.json'), '[]');
globalThis.fetch = async () => {
  throw new Error('Network is disabled in management tests');
};
const { getAuth, createMarketingAuth } = await import('../apps/marketing/lib/auth.ts');
const { businessDatabase, dashboard } = await import('../apps/marketing/lib/business.ts');
const { createCampaign, controlCampaign, unsubscribe } =
  await import('../apps/marketing/lib/campaigns.ts');
const { manageCampaign } = await import('../apps/marketing/lib/campaign-management.ts');
const { deliveryBudget } = await import('../apps/marketing/lib/delivery-budget.ts');
const { POST } = await import('../apps/marketing/app/api/workspace/route.ts');
const auth = await getAuth(),
  password = randomBytes(24).toString('hex');
const actors = [];
for (const row of roster) {
  const result = await createMarketingAuth(true).api.signUpEmail({
    body: { email: row.email, name: row.name, password },
  });
  actors.push({ ...row, userId: result.user.id });
}
const [one, two, admin] = actors,
  db = businessDatabase();
const hasStatus = (status) => (error) => error.status === status;
function campaign(status = 'draft', actor = one) {
  const item = createCampaign(actor, {
    name: 'QA campaign',
    subject: 'QA subject',
    body: 'Fictional campaign content for local tests.',
  });
  db.prepare('UPDATE marketing_campaigns SET status=? WHERE id=?').run(status, item.id);
  return item.id;
}
function recipient(id, status = 'pending') {
  const contact = randomUUID(),
    row = randomUUID(),
    email = `${row}@example.test`;
  const token = randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO marketing_contacts VALUES(?,?,?,?,?,?)').run(
    contact,
    one.userId,
    email,
    'Fictional permission',
    new Date().toISOString(),
    new Date().toISOString(),
  );
  db.prepare(
    'INSERT INTO marketing_recipients(id,campaign_id,contact_id,email,status,token_hash,token) VALUES(?,?,?,?,?,?,?)',
  ).run(row, id, contact, email, status, createHash('sha256').update(token).digest('hex'), token);
  return { row, contact, email, token };
}
const manage = (id, control, actor = one, confirmed = true) =>
  manageCampaign(actor, { id, control, confirmed });

test('completed campaigns archive reversibly without modifying recipients, events, quotas or opt-out links', () => {
  const id = campaign('completed'),
    item = recipient(id, 'accepted');
  db.prepare('INSERT INTO marketing_send_attempts VALUES(?,?,?,?,?)').run(
    item.row,
    one.userId,
    Date.now(),
    'accepted',
    'fixture-provider-id',
  );
  db.prepare('INSERT INTO marketing_recipient_delivery VALUES(?,?,?)').run(
    item.row,
    'delivered',
    Date.now(),
  );
  const before = deliveryBudget(one.userId);
  manage(id, 'archive');
  const archived = dashboard(one).campaigns.find((row) => row.id === id);
  assert(archived.archivedAt);
  assert.equal(archived.accepted, 1);
  assert.equal(archived.delivered, 1);
  assert.deepEqual(deliveryBudget(one.userId), before);
  assert.equal(
    db.prepare('SELECT status FROM marketing_campaigns WHERE id=?').get(id).status,
    'completed',
  );
  assert.equal(unsubscribe(item.token), true);
  manage(id, 'restore');
  assert.equal(dashboard(one).campaigns.find((row) => row.id === id).archivedAt, null);
  assert.equal(
    db.prepare('SELECT provider_id FROM marketing_send_attempts WHERE recipient_id=?').get(item.row)
      .provider_id,
    'fixture-provider-id',
  );
});
test('archive and restore are idempotent and audit only actual changes', () => {
  const id = campaign('completed');
  manage(id, 'archive');
  manage(id, 'archive');
  manage(id, 'restore');
  manage(id, 'restore');
  const actions = db
    .prepare('SELECT action FROM marketing_audit WHERE record_id=? AND action IN (?,?)')
    .all(id, 'campaign.archived', 'campaign.restored');
  assert.equal(actions.length, 2);
});
test('only owners can archive, restore or remove drafts, including against administrators', () => {
  for (const other of [two, admin])
    for (const control of ['archive', 'restore', 'deleteDraft'])
      assert.throws(() => manage(campaign(), control, other), hasStatus(404));
});
test('active sends and in-flight recipients must stop before archiving', () => {
  for (const status of ['queued', 'sending', 'draft'])
    assert.throws(() => manage(campaign(status), 'archive'), hasStatus(409));
  const id = campaign('paused'),
    item = recipient(id, 'processing');
  assert.throws(() => manage(id, 'archive'), hasStatus(409));
  db.prepare("UPDATE marketing_recipients SET status='pending' WHERE id=?").run(item.row);
  manage(id, 'archive');
  assert.throws(() => controlCampaign(one, { id, control: 'resume' }), hasStatus(409));
  manage(id, 'restore');
  assert.equal(
    db.prepare('SELECT status FROM marketing_campaigns WHERE id=?').get(id).status,
    'paused',
  );
  assert.equal(
    db.prepare('SELECT status FROM marketing_recipients WHERE id=?').get(item.row).status,
    'pending',
  );
});
test('unsent draft deletion needs confirmation and removes only its campaign associations', () => {
  const id = campaign(),
    second = campaign(),
    attachment = randomUUID();
  db.prepare('INSERT INTO marketing_attachments VALUES(?,?,?,?,?,?,?)').run(
    attachment,
    one.userId,
    'fixture.pdf',
    100,
    'application/pdf',
    '0'.repeat(64),
    new Date().toISOString(),
  );
  for (const value of [id, second])
    db.prepare('INSERT INTO marketing_campaign_attachments VALUES(?,?,0)').run(value, attachment);
  db.prepare('INSERT INTO marketing_campaign_audience VALUES(?,?)').run(id, '[]');
  assert.throws(() => manage(id, 'deleteDraft', one, false), hasStatus(400));
  manage(id, 'deleteDraft');
  assert.equal(db.prepare('SELECT id FROM marketing_campaigns WHERE id=?').get(id), undefined);
  for (const table of [
    'marketing_campaign_content',
    'marketing_campaign_audience',
    'marketing_campaign_attachments',
  ])
    assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE campaign_id=?`).get(id).n, 0);
  assert(db.prepare('SELECT id FROM marketing_attachments WHERE id=?').get(attachment));
  assert(
    db
      .prepare('SELECT campaign_id FROM marketing_campaign_attachments WHERE campaign_id=?')
      .get(second),
  );
  assert(
    db
      .prepare(
        "SELECT id FROM marketing_audit WHERE record_id=? AND action='campaign.draft_deleted'",
      )
      .get(id),
  );
});
test('no sent campaign or draft with recipients can be hard deleted', () => {
  for (const status of ['completed', 'paused', 'needs_review', 'queued', 'sending'])
    assert.throws(() => manage(campaign(status), 'deleteDraft'), hasStatus(409));
  const draft = campaign();
  recipient(draft, 'pending');
  assert.throws(() => manage(draft, 'deleteDraft'), hasStatus(409));
});
test('malformed actions and forged fields are rejected', () => {
  const id = campaign();
  for (const patch of [
    { control: ['restore'] },
    { control: 'delete' },
    { id: 1 },
    { ownerId: two.userId },
  ])
    assert.throws(
      () => manageCampaign(one, { id, control: 'deleteDraft', confirmed: true, ...patch }),
      hasStatus(400),
    );
});
test('HTTP management requires a session, same origin and campaign ownership', async () => {
  const id = campaign();
  const login = await auth.api.signInEmail({
    body: { email: one.email, password },
    asResponse: true,
  });
  const cookie = login.headers
    .getSetCookie()
    .map((item) => item.split(';')[0])
    .join('; ');
  const request = (body, session = cookie, origin = process.env.MARKETING_ORIGIN) =>
    new Request(process.env.MARKETING_ORIGIN + '/api/workspace', {
      method: 'POST',
      headers: { cookie: session, origin, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const body = { action: 'campaign.manage', id, control: 'deleteDraft', confirmed: true };
  assert.equal((await POST(request(body, ''))).status, 401);
  assert.equal((await POST(request(body, cookie, 'https://external.example.test'))).status, 403);
  assert.equal((await POST(request({ ...body, id: campaign('draft', two) }))).status, 404);
  const response = await POST(request(body));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
});
