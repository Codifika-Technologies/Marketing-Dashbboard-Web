import { chromium, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import '../apps/marketing/scripts/register-ts.mjs';

const root = process.cwd();
const imageMode = process.env.CODIFIKA_QA_EMAIL_IMAGES === 'true';
const output = path.join(
  root,
  imageMode ? 'docs/qa/campaign-email-images-local' : 'docs/qa/campaign-publication-local',
);
const temporary = await mkdtemp(path.join(tmpdir(), 'codifika-confirmation-browser-'));
await mkdir(output, { recursive: true });
const probe = createServer();
await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const base = `http://127.0.0.1:${port}`;
const email = 'qa-confirmation@marketing.codifika.net';
const password = randomBytes(24).toString('base64url');
Object.assign(process.env, {
  MARKETING_DATA_DIR: path.join(temporary, 'staff'),
  CODIFIKA_DATA_DIR: path.join(temporary, 'business'),
  MARKETING_ORIGIN: base,
  MARKETING_LOCAL_MODE: 'true',
  MARKETING_SEND_ENABLED: 'false',
  MARKETING_EMAIL_PROVIDER: 'ses',
  MARKETING_AUTH_SECRET: randomBytes(48).toString('base64url'),
  AWS_REGION: 'us-east-2',
  AWS_ACCESS_KEY_ID: 'fixture-not-a-real-key',
  AWS_SECRET_ACCESS_KEY: 'fixture-not-a-real-secret',
  AWS_SESSION_TOKEN: '',
  SES_DOMAIN: 'marketing.codifika.net',
  SES_SENDER_MODE: 'account',
  SES_CONFIGURATION_SET: 'my-first-configuration-set',
  SES_SNS_TOPIC_ARN: '',
});
await mkdir(process.env.MARKETING_DATA_DIR);
await mkdir(process.env.CODIFIKA_DATA_DIR);
await writeFile(
  path.join(process.env.MARKETING_DATA_DIR, 'advisors.json'),
  JSON.stringify([
    { email, name: 'QA ficticio', agentId: 'fixture-qa', role: 'advisor', enabled: true },
  ]),
);
process.chdir(path.join(root, 'apps/marketing'));
const { getAuth, createMarketingAuth } = await import('../apps/marketing/lib/auth.ts');
await getAuth();
await createMarketingAuth(true).api.signUpEmail({ body: { email, name: 'QA ficticio', password } });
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
  realEmailsSent: 0,
  realWorkerStarted: false,
  queuedRequestsIntercepted: 0,
  serverSendingEnabled: false,
  readinessMockedForUiBranches: true,
  layouts: [],
  audits: [],
  flows: [],
  errors: [],
  externalRequests: [],
  interference: [],
};
let browser;
let scenario = 'ready';
let lastQueue;
let releaseQueue;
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
  const context = await browser.newContext();
  const page = await context.newPage();
  const imageBuffers = imageMode
    ? await page.evaluate(() =>
        [
          [2400, 1200, '#245d80', 'Mensaje ficticio de QA'],
          [1600, 600, '#234856', 'Firma de prueba'],
        ].map(([width, height, color, label]) => {
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const drawing = canvas.getContext('2d');
          drawing.fillStyle = color;
          drawing.fillRect(0, 0, width, height);
          drawing.fillStyle = '#fff';
          drawing.font = `${Math.floor(width / 17)}px Arial`;
          drawing.fillText(label, width / 15, height / 2);
          return canvas.toDataURL('image/png').split(',')[1];
        }),
      )
    : [];
  page.on('pageerror', (error) => report.errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    if (message.text().includes('kaspersky-labs.com')) return;
    if (
      message
        .text()
        .startsWith(
          "Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed",
        )
    ) {
      report.interference.push(
        'Preview sandbox rejected script injection; iframe permissions unchanged',
      );
      return;
    }
    report.errors.push(message.text().slice(0, 250));
  });
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname.endsWith('kaspersky-labs.com')) {
      report.interference.push('External security software injection replaced by empty response');
      return route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
    }
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== base) {
      report.externalRequests.push(url.origin + url.pathname);
      return route.abort();
    }
    if (url.pathname === '/api/workspace' && request.method() === 'POST') {
      const input = request.postDataJSON();
      if (input.action === 'campaign.queue') {
        report.queuedRequestsIntercepted++;
        lastQueue = input;
        await new Promise((resolve) => {
          releaseQueue = resolve;
        });
        return route.fulfill({ status: 200, contentType: 'application/json', body: '{"count":2}' });
      }
      if (input.action === 'campaign.preview') {
        const response = await route.fetch();
        const data = await response.json();
        assert.equal(response.status(), 200);
        data.ready = scenario !== 'provider';
        data.budget = {
          limit: 300,
          used: 0,
          remaining: 300,
          rate: 1,
          reason:
            scenario === 'reputation'
              ? 'review'
              : scenario === 'configuration'
                ? 'configuration'
                : null,
          retryAt: null,
        };
        return route.fulfill({ response, json: data });
      }
    }
    return route.continue();
  });
  await page.goto(base + '/iniciar-sesion');
  await page.locator('input[name=email]').fill(email);
  await page.locator('input[name=password]').fill(password);
  await page.getByRole('button', { name: 'Acceder a mi espacio', exact: true }).click();
  await expect(page).toHaveURL(base + '/');
  const prepare = async (mode = 'ready') => {
    scenario = mode;
    await page.goto(base + '/');
    await expect(page.getByRole('link', { name: 'Ver demostración', exact: true })).toHaveCount(0);
    if (page.viewportSize().width <= 760)
      await page.getByRole('button', { name: 'Abrir menú', exact: true }).click();
    await page.getByRole('button', { name: 'Envíos masivos', exact: true }).click();
    await page
      .getByLabel('Correos a importar', { exact: true })
      .fill('one@example.test;two@example.test');
    await page.getByRole('button', { name: 'Añadir a la lista', exact: true }).click();
    for (const [index, name] of ['Persona uno', 'Persona dos'].entries()) {
      await page.getByLabel(`Nombre del contacto ${index + 1}`, { exact: true }).fill(name);
      await page
        .getByLabel(`Empresa del contacto ${index + 1}`, { exact: true })
        .fill('Empresa ficticia');
    }
    await page
      .getByLabel('Estos contactos autorizaron recibir comunicaciones comerciales.', {
        exact: true,
      })
      .check();
    await page
      .getByLabel('Origen de la autorización', { exact: true })
      .fill('Autorización ficticia de QA; no se envían correos');
    await page.getByRole('button', { name: 'Continuar al correo', exact: true }).click();
    await page.getByLabel('Nombre interno', { exact: true }).fill('Prueba visual aislada');
    await page.getByLabel('Asunto del correo', { exact: true }).fill('Hola {{nombre}}');
    await page
      .getByLabel('Mensaje', { exact: true })
      .fill('Hola {{nombre}}, este es un mensaje ficticio de QA para {{empresa}}.');
    if (imageMode) {
      await page
        .getByLabel('Insertar imagen en mensaje', { exact: true })
        .setInputFiles({
          name: 'body-fixture.png',
          mimeType: 'image/png',
          buffer: Buffer.from(imageBuffers[0], 'base64'),
        });
      await expect(page.getByRole('status').filter({ hasText: 'Preparando imagen' })).toHaveCount(
        0,
      );
      await page
        .getByLabel('Insertar imagen en firma', { exact: true })
        .setInputFiles({
          name: 'signature-fixture.png',
          mimeType: 'image/png',
          buffer: Buffer.from(imageBuffers[1], 'base64'),
        });
      await expect(page.getByRole('status').filter({ hasText: 'Preparando imagen' })).toHaveCount(
        0,
      );
    }
    await page.getByRole('button', { name: 'Guardar y revisar borrador', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Revisa y confirma el envío', exact: true }),
    ).toBeVisible();
  };
  const send = () => page.getByRole('button', { name: 'Publicar y enviar campaña', exact: true });
  const capture = async (name) => {
    await page.evaluate(() => document.fonts.ready);
    await page
      .locator('iframe[title="Vista previa del contenido del correo"]')
      .scrollIntoViewIfNeeded();
    await expect(
      page.frameLocator('iframe[title="Vista previa del contenido del correo"]').locator('body'),
    ).toContainText('Hola Persona uno');
    if (imageMode) {
      const images = page
        .frameLocator('iframe[title="Vista previa del contenido del correo"]')
        .locator('img');
      await expect(images).toHaveCount(2);
      await images.evaluateAll((elements) => Promise.all(elements.map((image) => image.decode())));
      const widths = await images.evaluateAll((elements) =>
        elements.map((image) => image.getBoundingClientRect().width),
      );
      assert.ok(widths[0] > 0 && widths[0] <= 560);
      assert.ok(widths[1] > 0 && widths[1] <= 240);
      assert.ok(
        await page
          .frameLocator('iframe[title="Vista previa del contenido del correo"]')
          .locator('html')
          .evaluate((element) => element.scrollWidth <= innerWidth),
      );
    }
    if (page.viewportSize().width <= 760)
      await page.screenshot({ path: path.join(output, `${name}-preview.png`) });
    await page.evaluate(() => {
      document.activeElement?.blur();
      window.scrollTo(0, 0);
    });
    await page.waitForTimeout(200);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    report.audits.push({
      name,
      violations: results.violations.map((v) => ({
        id: v.id,
        targets: v.nodes.map((n) => n.target),
      })),
    });
    await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true });
    assert.equal(results.violations.length, 0, name);
  };
  await prepare();
  await expect(send()).toBeEnabled();
  await expect(page.getByLabel(/Para confirmar escribe/)).toHaveCount(0);
  for (const width of [360, 390, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect(send()).toBeEnabled();
    await expect(
      page.getByText(
        'Al publicar se enviará un correo individual a los 2 destinatarios revisados.',
        { exact: true },
      ),
    ).toBeVisible();
    await capture(`ready-${width}`);
    report.layouts.push(width);
  }
  assert.equal(report.queuedRequestsIntercepted, 0, 'Reviewing alone never publishes a campaign');
  await page.setViewportSize({ width: 390, height: 1000 });
  await prepare('reputation');
  await expect(send()).toBeDisabled();
  await expect(
    page.getByText(
      'El envío está detenido por rebotes o quejas. Un administrador debe revisarlo.',
      { exact: true },
    ),
  ).toBeVisible();
  await capture('reputation-hold-390');
  await prepare('provider');
  await expect(send()).toBeDisabled();
  await expect(
    page.getByText(
      'El envío no está disponible para tu cuenta. Revisa el remitente autorizado y la conexión del servicio.',
      { exact: true },
    ),
  ).toBeVisible();
  await capture('provider-blocked-390');
  await prepare('configuration');
  await expect(send()).toBeDisabled();
  await expect(
    page.getByText('Un administrador debe revisar la configuración del cupo antes de enviar.', {
      exact: true,
    }),
  ).toBeVisible();
  await capture('configuration-blocked-390');
  await prepare();
  await page.getByRole('button', { name: 'Ver correo de Persona dos', exact: true }).click();
  await expect(
    page.frameLocator('iframe[title="Vista previa del contenido del correo"]').locator('body'),
  ).toContainText('Hola Persona dos');
  await send().click();
  await expect.poll(() => report.queuedRequestsIntercepted).toBe(1);
  const publishing = page.getByRole('button', { name: 'Publicando campaña…', exact: true });
  await expect(publishing).toBeDisabled();
  await publishing.evaluate((button) => button.click());
  assert.equal(report.queuedRequestsIntercepted, 1);
  releaseQueue();
  await expect(
    page.getByRole('status').filter({ hasText: 'Campaña publicada y puesta en cola.' }),
  ).toBeVisible();
  assert.equal(report.queuedRequestsIntercepted, 1);
  assert.equal(lastQueue.publish, true);
  assert.equal(lastQueue.recipientCount, 2);
  assert.equal(new Set(lastQueue.contactIds).size, 2);
  assert.ok(lastQueue.revision);
  assert.equal('confirmation' in lastQueue, false);
  report.flows.push(
    'Demo link removed from the authenticated dashboard',
    'Publication button is ready without typing a challenge; reviewed count remains visible',
    'No automatic publication while reviewing or changing the preview recipient',
    'Reputation, provider and configuration blockers are visible and remain enforced',
    'Explicit click submits all reviewed recipients, revision, count and publication intent',
    'Busy button blocks repeated clicks; only one intercepted queue request; real worker never started',
  );
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.externalRequests, []);
} catch (error) {
  report.failure = error.message;
  throw error;
} finally {
  await writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  await browser?.close();
  server.kill('SIGTERM');
  console.log(
    JSON.stringify({
      output,
      layouts: report.layouts.length,
      audits: report.audits.length,
      errors: report.errors.length,
      realEmailsSent: 0,
      failure: report.failure,
    }),
  );
}
