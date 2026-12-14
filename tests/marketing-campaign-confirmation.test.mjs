import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import '../apps/marketing/scripts/register-ts.mjs';
import { isCampaignConfirmation } from '../apps/marketing/lib/campaign-confirmation.ts';

test('confirmation tolerates case and spaces but preserves the exact count and action', () => {
  for (const value of ['ENVIAR 2', 'enviar 2', 'Enviar 2', '  eNvIaR   2  ', '\tENVIAR\t2\n'])
    assert.equal(isCampaignConfirmation(value, 2), true, value);
  for (const value of [
    '',
    'ENVIAR',
    'ENVIAR 1',
    'ENVIAR 20',
    'ENVIAR 02',
    'ENVIAR2',
    'ENVIAR 2 y 3',
    'ENVIAR 2\nENVIAR 3',
    'ENVIAR\n2',
    'ENVIAR 2.0',
    'ENVIAR +2',
    'ENVIAR ２',
    null,
    undefined,
    2,
    { confirmation: 'ENVIAR 2' },
  ])
    assert.equal(isCampaignConfirmation(value, 2), false, String(value));
  for (const count of [0, -1, 1.5, 501, NaN, Infinity])
    assert.equal(isCampaignConfirmation(`ENVIAR ${count}`, count), false);
  assert.equal(isCampaignConfirmation('ENVIAR 500', 500), true);
  assert.equal(isCampaignConfirmation(' '.repeat(65) + 'ENVIAR 2', 2), false);
});

test('server accepts lowercase confirmation and rejects wrong counts, stale reviews and duplicates', async () => {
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
    ],
    consent: true,
    source: 'Autorización ficticia de una prueba automatizada aislada',
  });
  const campaign = createCampaign(actor, {
    name: 'QA confirmación',
    subject: 'Asunto ficticio',
    body: 'Prueba aislada: el worker no se inicia ni se envían correos.',
  });
  const preview = previewCampaign(actor, campaign.id);
  assert.equal(preview.recipients.length, 2);
  const db = businessDatabase();
  for (const value of ['enviar 1', 'enviar 20', 'ENVIAR 02', 'ENVIAR 2 extra']) {
    assert.throws(
      () =>
        enqueueCampaign(actor, {
          id: campaign.id,
          revision: preview.revision,
          confirmation: value,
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
        confirmation: 'enviar 2',
      }),
    (error) => error.status === 409,
  );
  assert.deepEqual(
    enqueueCampaign(actor, {
      id: campaign.id,
      revision: preview.revision,
      confirmation: '  enviar   2 ',
    }),
    { count: 2 },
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
        confirmation: 'ENVIAR 2',
      }),
    (error) => error.status === 409,
  );
});
