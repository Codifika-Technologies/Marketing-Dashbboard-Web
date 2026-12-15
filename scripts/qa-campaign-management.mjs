import { chromium, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import '../apps/marketing/scripts/register-ts.mjs';
const root = process.cwd(),
  output = path.join(root, 'docs/qa/marketing/campaign-management-local-20261214');
await mkdir(output, { recursive: true });
const temporary = await mkdtemp(path.join(tmpdir(), 'codifika-manage-browser-'));
const probe = createServer();
await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const base = `http://127.0.0.1:${port}`,
  email = 'qa-campaigns@marketing.codifika.net',
  password = randomBytes(24).toString('hex');
Object.assign(process.env, {
  MARKETING_DATA_DIR: path.join(temporary, 'auth'),
  CODIFIKA_DATA_DIR: path.join(temporary, 'business'),
  MARKETING_ORIGIN: base,
  MARKETING_LOCAL_MODE: 'true',
  MARKETING_SEND_ENABLED: 'false',
  MARKETING_AUTH_SECRET: randomBytes(48).toString('hex'),
  AWS_ACCESS_KEY_ID: '',
  AWS_SECRET_ACCESS_KEY: '',
  AWS_SESSION_TOKEN: '',
  MAILGUN_API_KEY: '',
});
await mkdir(process.env.MARKETING_DATA_DIR);
await mkdir(process.env.CODIFIKA_DATA_DIR);
const advisor = {
  email,
  name: 'Asesora de prueba',
  agentId: 'qa-management',
  role: 'advisor',
  enabled: true,
};
await writeFile(
  path.join(process.env.MARKETING_DATA_DIR, 'advisors.json'),
  JSON.stringify([advisor]),
);
await writeFile(path.join(process.env.CODIFIKA_DATA_DIR, 'agents.json'), '[]');
process.chdir(path.join(root, 'apps/marketing'));
const { getAuth, createMarketingAuth } = await import('../apps/marketing/lib/auth.ts');
const { businessDatabase } = await import('../apps/marketing/lib/business.ts');
const { createCampaign } = await import('../apps/marketing/lib/campaigns.ts');
await getAuth();
const user = await createMarketingAuth(true).api.signUpEmail({
  body: { email, name: advisor.name, password },
});
const actor = { ...advisor, userId: user.user.id },
  db = businessDatabase();
function fixture(name, status, accepted = 0, pending = 0) {
  const { id } = createCampaign(actor, {
    name,
    subject: name,
    body: 'Contenido ficticio de QA. No se enviara ningun mensaje.',
  });
  db.prepare('UPDATE marketing_campaigns SET status=? WHERE id=?').run(status, id);
  for (let index = 0; index < accepted + pending; index++) {
    const contact = randomUUID(),
      recipient = randomUUID(),
      token = randomBytes(32).toString('base64url');
    const address = `contact-${recipient}@example.test`;
    db.prepare('INSERT INTO marketing_contacts VALUES(?,?,?,?,?,?)').run(
      contact,
      actor.userId,
      address,
      'Permiso ficticio',
      new Date().toISOString(),
      new Date().toISOString(),
    );
    db.prepare(
      'INSERT INTO marketing_recipients(id,campaign_id,contact_id,email,status,token_hash,token) VALUES(?,?,?,?,?,?,?)',
    ).run(
      recipient,
      id,
      contact,
      address,
      index < accepted ? 'accepted' : 'pending',
      createHash('sha256').update(token).digest('hex'),
      token,
    );
    if (index < accepted) {
      db.prepare('INSERT INTO marketing_send_attempts VALUES(?,?,?,?,?)').run(
        recipient,
        actor.userId,
        Date.now(),
        'accepted',
        'fixture-id',
      );
      db.prepare('INSERT INTO marketing_recipient_delivery VALUES(?,?,?)').run(
        recipient,
        'delivered',
        Date.now(),
      );
    }
  }
  return id;
}
const completed = fixture('Presentacion procesada de ejemplo', 'completed', 2);
const draft = fixture('Borrador descartable de ejemplo', 'draft');
const active = fixture('Seguimiento en proceso de ejemplo', 'sending', 1, 1);
const require = createRequire(import.meta.url);
const server = spawn(
  process.execPath,
  [
    require.resolve('next/dist/bin/next'),
    'start',
    '--hostname',
    '127.0.0.1',
    '--port',
    String(port),
  ],
  {
    cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1' },
    stdio: 'ignore',
  },
);
const report = {
  isolatedData: true,
  realEmailsSent: 0,
  workerStarted: false,
  published: false,
  queueRequests: 0,
  layouts: [],
  audits: [],
  flows: [],
  errors: [],
  externalRequests: [],
  interference: [],
};
let browser;
try {
  await expect
    .poll(
      async () => {
        try {
          return (await fetch(base + '/iniciar-sesion')).status;
        } catch {
          return 0;
        }
      },
      { timeout: 30000 },
    )
    .toBe(200);
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => report.errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('kaspersky-labs.com'))
      report.errors.push(message.text().slice(0, 250));
  });
  await page.route('**/*', async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (url.hostname.endsWith('kaspersky-labs.com')) {
      report.interference.push('Security software injection replaced with empty response');
      return route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
    }
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== base) {
      report.externalRequests.push(url.origin + url.pathname);
      return route.abort();
    }
    if (
      url.pathname === '/api/workspace' &&
      request.method() === 'POST' &&
      request.postDataJSON().action === 'campaign.queue'
    ) {
      report.queueRequests++;
      return route.abort();
    }
    return route.continue();
  });
  await page.goto(base + '/iniciar-sesion');
  await page.locator('input[name=email]').fill(email);
  await page.locator('input[name=password]').fill(password);
  await page.getByRole('button', { name: 'Acceder a mi espacio', exact: true }).click();
  await expect(page).toHaveURL(base + '/');
  await page.getByRole('button', { name: 'Envíos masivos', exact: true }).click();
  await page.getByRole('button', { name: /^Campañas guardadas/ }).click();
  const card = (id) => page.locator(`[data-campaign="${id}"]`);
  const archive = (id) => card(id).getByRole('button', { name: /^Archivar campaña/ });
  await expect(archive(completed)).toBeEnabled();
  await expect(archive(active)).toBeDisabled();
  report.flows.push('Completed campaign can archive; active campaign must pause first');
  for (const width of [360, 390, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.evaluate(() => {
      document.activeElement?.blur();
      window.scrollTo(0, 0);
    });
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `Overflow at ${width}`,
    );
    const audit = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    report.audits.push({
      name: `cards-${width}`,
      violations: audit.violations.map((item) => ({
        id: item.id,
        targets: item.nodes.map((node) => node.target),
      })),
    });
    await page.screenshot({ path: path.join(output, `cards-${width}.png`), fullPage: true });
    assert.equal(audit.violations.length, 0);
    report.layouts.push(width);
  }
  await page.setViewportSize({ width: 390, height: 1000 });
  await card(draft)
    .getByRole('button', { name: /^Eliminar borrador/ })
    .click();
  await expect(
    card(draft).getByRole('button', { name: 'Sí, eliminar borrador', exact: true }),
  ).toBeFocused();
  await page.evaluate(() => {
    document.activeElement?.blur();
    window.scrollTo(0, 0);
  });
  await page.screenshot({ path: path.join(output, 'delete-confirmation-390.png'), fullPage: true });
  const confirmationAudit = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  assert.equal(confirmationAudit.violations.length, 0);
  report.audits.push({ name: 'delete-confirmation-390', violations: [] });
  await card(draft).getByRole('button', { name: 'Cancelar', exact: true }).click();
  assert(db.prepare('SELECT id FROM marketing_campaigns WHERE id=?').get(draft));
  await card(draft)
    .getByRole('button', { name: /^Eliminar borrador/ })
    .click();
  await card(draft).getByRole('button', { name: 'Sí, eliminar borrador', exact: true }).click();
  await expect(card(draft)).toHaveCount(0);
  assert.equal(db.prepare('SELECT id FROM marketing_campaigns WHERE id=?').get(draft), undefined);
  report.flows.push('Draft deletion can be cancelled; confirmed deletion removes only the draft');
  const recipientCount = db.prepare('SELECT COUNT(*) AS n FROM marketing_recipients').get().n;
  const attemptCount = db.prepare('SELECT COUNT(*) AS n FROM marketing_send_attempts').get().n;
  await page.setViewportSize({ width: 1440, height: 1000 });
  await archive(completed).click();
  await page.evaluate(() => {
    document.activeElement?.blur();
    window.scrollTo(0, 0);
  });
  await page.screenshot({
    path: path.join(output, 'archive-confirmation-1440.png'),
    fullPage: true,
  });
  await card(completed).getByRole('button', { name: 'Sí, archivar campaña', exact: true }).click();
  await expect(card(completed)).toHaveCount(0);
  await page.getByRole('button', { name: /^Archivadas \(/ }).click();
  await expect(card(completed)).toBeVisible();
  await page.evaluate(() => {
    document.activeElement?.blur();
    window.scrollTo(0, 0);
  });
  await page.screenshot({ path: path.join(output, 'archived-1440.png'), fullPage: true });
  await card(completed)
    .getByRole('button', { name: /^Restaurar campaña/ })
    .click();
  await card(completed).getByRole('button', { name: 'Sí, restaurar campaña', exact: true }).click();
  await expect(card(completed)).toHaveCount(0);
  await page.getByRole('button', { name: /^Sin archivar \(/ }).click();
  await expect(card(completed)).toBeVisible();
  report.flows.push(
    'Archive removes the sent card; Archived shows it; restore returns it without resending',
  );
  await card(active)
    .getByRole('button', { name: /^Pausar/ })
    .click();
  await expect(archive(active)).toBeEnabled();
  await archive(active).click();
  await card(active).getByRole('button', { name: 'Sí, archivar campaña', exact: true }).click();
  await expect(card(active)).toHaveCount(0);
  await page.getByRole('button', { name: /^Archivadas \(/ }).click();
  await card(active)
    .getByRole('button', { name: /^Restaurar campaña/ })
    .click();
  await card(active).getByRole('button', { name: 'Sí, restaurar campaña', exact: true }).click();
  assert.equal(
    db.prepare('SELECT status FROM marketing_campaigns WHERE id=?').get(active).status,
    'paused',
  );
  assert.equal(
    db.prepare('SELECT COUNT(*) AS n FROM marketing_recipients').get().n,
    recipientCount,
  );
  assert.equal(
    db.prepare('SELECT COUNT(*) AS n FROM marketing_send_attempts').get().n,
    attemptCount,
  );
  report.flows.push(
    'Pause then archive works; restoring keeps pending sends paused and preserves counts',
  );
  assert.equal(report.queueRequests, 0);
  assert.equal(report.errors.length, 0);
  assert.equal(report.externalRequests.length, 0);
  console.log(JSON.stringify(report, null, 2));
} finally {
  await writeFile(path.join(output, 'validation.json'), JSON.stringify(report, null, 2));
  await browser?.close();
  server.kill();
}
