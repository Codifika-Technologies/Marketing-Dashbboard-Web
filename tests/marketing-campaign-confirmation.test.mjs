import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import '../apps/marketing/scripts/register-ts.mjs';
test('explicit publication binds the full reviewed audience and rejects stale reviews and duplicates', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'codifika-confirmation-test-'));
  Object.assign(process.env, {
    MARKETING_DATA_DIR: path.join(directory, 'staff'),
    CODIFIKA_DATA_DIR: path.join(directory, 'business'),
    MARKETING_ORIGIN: 'https://marketing.example.test',
    MARKETING_AUTH_SECRET: randomBytes(48).toString('base64url'),
    MARKETING_EMAIL_PROVIDER: 'ses',
    MARKETING_SEND_ENABLED: 'true',
    AWS_REGION: 'us-east-2',
    AWS_ACCESS_KEY_ID: 'fixture-access-key',
    AWS_SECRET_ACCESS_KEY: 'fixture-secret-key',
    AWS_SESSION_TOKEN: '',
    SES_DOMAIN: 'marketing.codifika.net',
    SES_SENDER_MODE: 'account',
    SES_CONFIGURATION_SET: 'my-first-configuration-set',
  });
  mkdirSync(process.env.MARKETING_DATA_DIR);
  mkdirSync(process.env.CODIFIKA_DATA_DIR);
  const identity = {
    email: 'confirmation@marketing.codifika.net',
    name: 'QA ficticio',
    agentId: 'fixture-confirmation',
    role: 'advisor',
    enabled: true,
  };
  writeFileSync(
    path.join(process.env.MARKETING_DATA_DIR, 'advisors.json'),
    JSON.stringify([identity]),
  );
  const { getAuth, createMarketingAuth } = await import('../apps/marketing/lib/auth.ts');
  const { businessDatabase } = await import('../apps/marketing/lib/business.ts');
  const { importContacts, createCampaign, previewCampaign, enqueueCampaign } =
    await import('../apps/marketing/lib/campaigns.ts');
  await getAuth();
  const user = await createMarketingAuth(true).api.signUpEmail({
    body: {
      email: identity.email,
      name: identity.name,
      password: randomBytes(24).toString('base64url'),
    },
  });
  const actor = { ...identity, userId: user.user.id };
  importContacts(actor, {
    contacts: [
      { email: 'one@example.test', name: 'Persona uno', company: 'Empresa ficticia' },
      { email: 'two@example.test', name: 'Persona dos', company: 'Empresa ficticia' },
      { email: 'other@example.test', name: 'Fuera de la campaña', company: 'Empresa ficticia' },
    ],
    consent: true,
    source: 'Autorización ficticia de una prueba automatizada aislada',
  });
  const db = businessDatabase();
  const contactIds = db
    .prepare('SELECT id FROM marketing_contacts WHERE email IN (?,?) ORDER BY email')
    .all('one@example.test', 'two@example.test')
    .map((contact) => contact.id);
  const campaign = createCampaign(actor, {
    name: 'QA confirmación',
    subject: 'Asunto ficticio',
    body: 'Prueba aislada: el worker no se inicia ni se envían correos.',
    contactIds,
  });
  const preview = previewCampaign(actor, campaign.id);
  assert.equal(preview.recipients.length, 2);
  for (const input of [
    {},
    { confirmation: 'ENVIAR 2' },
    { publish: false, recipientCount: 2 },
    { publish: 'true', recipientCount: 2 },
    { publish: 1, recipientCount: 2 },
    { publish: true },
    { publish: true, recipientCount: 1 },
    { publish: true, recipientCount: 20 },
    { publish: true, recipientCount: '2' },
  ]) {
    assert.throws(
      () =>
        enqueueCampaign(actor, {
          id: campaign.id,
          revision: preview.revision,
          ...input,
        }),
      (error) => error.status === 409,
    );
    assert.equal(
      db.prepare('SELECT status FROM marketing_campaigns WHERE id=?').get(campaign.id).status,
      'draft',
    );
  }
  assert.throws(
    () =>
      enqueueCampaign(actor, {
        id: campaign.id,
        revision: 'stale-review',
        publish: true,
        recipientCount: 2,
      }),
    (error) => error.status === 409,
  );
  // Even a valid new count cannot replace the reviewed audience without a new review.
  assert.throws(
    () =>
      enqueueCampaign(actor, {
        id: campaign.id,
        contactIds: [contactIds[0]],
        revision: preview.revision,
        publish: true,
        recipientCount: 1,
      }),
    (error) => error.status === 409,
  );
  assert.deepEqual(
    enqueueCampaign(actor, {
      id: campaign.id,
      revision: preview.revision,
      contactIds,
      publish: true,
      recipientCount: 2,
    }),
    { count: 2 },
  );
  assert.deepEqual(
    db
      .prepare('SELECT email FROM marketing_recipients WHERE campaign_id=? ORDER BY email')
      .all(campaign.id)
      .map((row) => row.email),
    ['one@example.test', 'two@example.test'],
  );
  assert.equal(
    db
      .prepare('SELECT COUNT(*) AS total FROM marketing_recipients WHERE campaign_id=?')
      .get(campaign.id).total,
    2,
  );
  assert.throws(
    () =>
      enqueueCampaign(actor, {
        id: campaign.id,
        revision: preview.revision,
        publish: true,
        recipientCount: 2,
      }),
    (error) => error.status === 409,
  );
});
