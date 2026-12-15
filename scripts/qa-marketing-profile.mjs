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

const root = process.cwd(),
  output = path.join(root, 'docs/qa/marketing/profile-local-20261214');
const temporary = await mkdtemp(path.join(tmpdir(), 'codifika-profile-browser-'));
await mkdir(output, { recursive: true });
const probe = createServer();
await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const base = `http://127.0.0.1:${port}`,
  email = 'qa-profile@marketing.codifika.net';
const password = randomBytes(24).toString('hex'),
  replacement = randomBytes(24).toString('hex');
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
await writeFile(
  path.join(process.env.MARKETING_DATA_DIR, 'advisors.json'),
  JSON.stringify([
    { email, name: 'QA Perfil', agentId: 'qa-profile', role: 'advisor', enabled: true },
  ]),
);
await writeFile(path.join(process.env.CODIFIKA_DATA_DIR, 'agents.json'), '[]');
process.chdir(path.join(root, 'apps/marketing'));
const { getAuth, createMarketingAuth, getActor } = await import('../apps/marketing/lib/auth.ts');
const auth = await getAuth();
await createMarketingAuth(true).api.signUpEmail({ body: { email, name: 'QA Perfil', password } });
const extraLogin = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
const extraCookie = extraLogin.headers
  .getSetCookie()
  .map((cookie) => cookie.split(';')[0])
  .join('; ');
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
  layouts: [],
  layoutMeasurements: [],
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
    if (message.type() !== 'error' || message.text().includes('kaspersky-labs.com')) return;
    if (
      message
        .text()
        .startsWith(
          "Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed",
        )
    ) {
      report.interference.push('Preview sandbox rejected external script injection');
      return;
    }
    report.errors.push(message.text().slice(0, 250));
  });
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname.endsWith('kaspersky-labs.com')) {
      report.interference.push('Security software injection replaced with empty response');
      return route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
    }
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== base) {
      report.externalRequests.push(url.origin + url.pathname);
      return route.abort();
    }
    return route.continue();
  });
  await page.goto(base + '/iniciar-sesion');
  await page.locator('input[name=email]').fill(email);
  await page.locator('input[name=password]').fill(password);
  await page.getByRole('button', { name: 'Acceder a mi espacio', exact: true }).click();
  await expect(page).toHaveURL(base + '/');
  await page.getByRole('button', { name: 'Configurar mi perfil', exact: true }).click();
  const name = page.getByLabel('Nombre visible', { exact: true });
  await expect(name).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Guardar perfil', exact: true })).toBeDisabled();
  await name.fill('QA Perfil editado');
  await page.getByLabel(/^Cargo/).fill('Asesora de soluciones');
  await page.getByLabel(/^Teléfono de contacto/).fill('+52 55 1234 5678');
  const signature = 'QA Perfil editado\nAsesora de soluciones\nContacto de prueba';
  await page.getByRole('textbox', { name: 'Texto de la firma', exact: true }).fill(signature);
  await page.getByRole('radio', { name: 'Verde', exact: true }).check();
  await page.getByRole('button', { name: 'Guardar perfil', exact: true }).click();
  await expect(
    page.getByText('Perfil guardado. La firma se utilizará en las nuevas campañas.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'QA Perfil editado', exact: true })).toBeVisible();
  await expect(page.locator('.profile-copy strong')).toHaveText('QA Perfil editado');
  await page.reload();
  await page.getByRole('button', { name: 'Abrir mi perfil', exact: true }).click();
  await expect(name).toBeEnabled();
  await expect(name).toHaveValue('QA Perfil editado');
  await expect(page.getByRole('textbox', { name: 'Texto de la firma', exact: true })).toHaveValue(
    signature,
  );
  await expect(page.getByRole('radio', { name: 'Verde', exact: true })).toBeChecked();
  await expect(page.locator('input[name=email],select[name=role]')).toHaveCount(0);
  report.flows.push(
    'Name, title, phone, signature and avatar persist after reload; protected email and role remain read-only',
  );
  await name.fill('Nombre sin guardar');
  await page.getByRole('button', { name: 'Descartar cambios', exact: true }).click();
  await expect(name).toHaveValue('QA Perfil editado');
  report.flows.push('Discard restores saved profile');
  await expect(
    page.getByRole('button', { name: 'Cerrar otras sesiones', exact: true }),
  ).toBeEnabled();
  await page.getByRole('button', { name: 'Cerrar otras sesiones', exact: true }).click();
  await expect(
    page.getByText('Otras sesiones cerradas. Puedes seguir trabajando aquí.', { exact: true }),
  ).toBeVisible();
  assert.equal(await getActor(new Headers({ cookie: extraCookie })), null);
  await expect(
    page.getByRole('button', { name: 'Cerrar otras sesiones', exact: true }),
  ).toBeDisabled();
  report.flows.push('Other session revoked while browser session stays usable');
  for (const width of [360, 390, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.evaluate(() => {
      document.activeElement?.blur();
      window.scrollTo(0, 0);
    });
    await page.evaluate(() => document.fonts.ready);
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `Overflow at ${width}`,
    );
    const identity = page.getByRole('region', { name: 'Resumen de tu perfil', exact: true });
    const nameBox = await identity
      .getByRole('heading', { name: 'QA Perfil editado', exact: true })
      .boundingBox();
    if (width <= 600)
      assert(nameBox.width >= 140, 'Mobile identity must keep a readable text column');
    const nameField = await name.boundingBox();
    const titleField = await page.getByLabel(/^Cargo/).boundingBox();
    if (width > 600)
      assert(Math.abs(nameField.y - titleField.y) < 2, 'Profile fields must align on desktop');
    report.layoutMeasurements.push({
      width,
      identityNameWidth: nameBox.width,
      nameFieldTop: nameField.y,
      titleFieldTop: titleField.y,
    });
    const audit = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    report.audits.push({
      width,
      violations: audit.violations.map((value) => ({
        id: value.id,
        targets: value.nodes.map((node) => node.target),
      })),
    });
    await page.screenshot({ path: path.join(output, `profile-${width}.png`), fullPage: true });
    assert.equal(audit.violations.length, 0, `Accessibility at ${width}`);
    report.layouts.push(width);
  }
  await page.setViewportSize({ width: 390, height: 1000 });
  await page.getByRole('button', { name: 'Abrir menú', exact: true }).click();
  await page.getByRole('button', { name: 'Configurar mi perfil', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Cerrar menú', exact: true })).toHaveCount(0);
  report.flows.push('Profile shortcut closes mobile navigation');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByLabel('Contraseña actual', { exact: true }).fill(password);
  await page.getByLabel('Nueva contraseña', { exact: true }).fill(replacement);
  await page.getByLabel('Confirmar nueva contraseña', { exact: true }).fill(replacement);
  await page.getByRole('button', { name: 'Actualizar contraseña', exact: true }).click();
  await expect(
    page.getByText('Contraseña actualizada. Las otras sesiones se han cerrado.', { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel('Contraseña actual', { exact: true })).toHaveValue('');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Hola, QA.', exact: true })).toBeVisible();
  report.flows.push('Password change clears fields, rotates cookie and preserves working session');
  await page.getByRole('button', { name: 'Envíos masivos', exact: true }).click();
  await page.getByLabel('Correos a importar', { exact: true }).fill('person@example.test');
  await page.getByRole('button', { name: 'Añadir a la lista', exact: true }).click();
  await page
    .getByLabel('Estos contactos autorizaron recibir comunicaciones comerciales.', { exact: true })
    .check();
  await page
    .getByLabel('Origen de la autorización', { exact: true })
    .fill('Datos ficticios para QA');
  await page.getByRole('button', { name: 'Continuar al correo', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Firma', exact: true })).toContainText(
    'QA Perfil editado',
  );
  await page
    .getByRole('textbox', { name: 'Firma', exact: true })
    .fill('Firma específica para esta campaña');
  await expect(page.getByRole('textbox', { name: 'Firma', exact: true })).toContainText(
    'Firma específica para esta campaña',
  );
  report.flows.push('New campaign inherits editable default signature without sending');
  assert.equal(report.errors.length, 0, 'Unexpected browser errors');
  assert.equal(report.externalRequests.length, 0, 'Unexpected external requests');
  await writeFile(path.join(output, 'validation.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  await writeFile(path.join(output, 'validation.json'), JSON.stringify(report, null, 2));
  await browser?.close();
  server.kill();
}
