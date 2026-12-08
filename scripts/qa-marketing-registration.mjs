import { chromium, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { mkdir, writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = process.cwd();
const directory = await mkdtemp(path.join(tmpdir(), 'codifika-registration-qa-'));
const base = 'http://127.0.0.1:3098';
const output = 'docs/qa/marketing/registration';
await mkdir(output, { recursive: true });
const server = spawn(
  process.execPath,
  [
    path.join(root, 'node_modules/next/dist/bin/next'),
    'start',
    '--hostname',
    '127.0.0.1',
    '--port',
    '3098',
  ],
  {
    cwd: path.join(root, 'apps/marketing'),
    env: {
      ...process.env,
      NODE_ENV: 'production',
      MARKETING_LOCAL_MODE: 'true',
      MARKETING_ORIGIN: base,
      MARKETING_DATA_DIR: path.join(directory, 'staff'),
      CODIFIKA_DATA_DIR: path.join(directory, 'business'),
      MARKETING_AUTH_SECRET: randomBytes(48).toString('base64url'),
      MAILGUN_API_KEY: '',
      MARKETING_SEND_ENABLED: 'false',
    },
    stdio: 'ignore',
  },
);
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ reducedMotion: 'reduce' });
await context.route(/https?:\/\/[^/]*kaspersky-labs\.com\//, (route) =>
  route.fulfill({ status: 200, contentType: 'application/javascript', body: '' }),
);
const page = await context.newPage();
const report = { layouts: [], errors: [], registrationRequests: 0, functional: [] };
page.on('pageerror', (error) => report.errors.push(error.message));
page.on('console', (message) => {
  if (message.type() === 'error') report.errors.push(message.text());
});
page.on('request', (request) => {
  if (request.url() === `${base}/api/registro` && request.method() === 'POST')
    report.registrationRequests++;
});
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try {
      ready = (await fetch(`${base}/registro`)).ok;
    } catch {}
    if (ready) break;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  assert.ok(ready, 'Isolated production server did not start');
  for (const [width, height] of [
    [1440, 900],
    [1366, 768],
    [1280, 720],
    [1280, 600],
    [768, 1024],
    [390, 844],
    [320, 667],
    [320, 568],
    [360, 640],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    for (const view of ['iniciar-sesion', 'registro']) {
      await page.goto(`${base}/${view}`);
      await page.evaluate(() => document.fonts.ready);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (view === 'registro') {
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight),
          `Registration requires vertical scrolling at ${width}x${height}`,
        );
        for (const selector of [
          '#registration-name',
          '#registration-email',
          '#registration-password',
          '#registration-confirmPassword',
          'button[type="submit"]',
          'a[href="/iniciar-sesion"]',
        ]) {
          const bounds = await page.locator(selector).boundingBox();
          assert.ok(
            bounds && bounds.y >= 0 && bounds.y + bounds.height <= height,
            `Clipped registration control: ${selector}`,
          );
        }
      }
      const axe = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      report.layouts.push({
        view,
        width,
        height,
        documentHeight: await page.evaluate(() => document.documentElement.scrollHeight),
        violations: axe.violations.map((v) => ({
          id: v.id,
          targets: v.nodes.map((n) => n.target),
        })),
      });
      await page.screenshot({ path: `${output}/${view}-${width}.png`, fullPage: true });
    }
  }
  await page.goto(`${base}/iniciar-sesion`);
  const register = page.getByRole('link', { name: 'Registrarme' });
  await register.focus();
  await expect(register).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${base}/registro`);
  await page.getByLabel('Nombre completo').fill('Persona de prueba');
  await page.getByLabel('Correo corporativo').fill('registration-qa@example.com');
  const password = randomBytes(24).toString('base64url');
  const first = page.getByLabel('Contraseña', { exact: true });
  const confirmation = page.getByLabel('Confirmar contraseña', { exact: true });
  await first.fill(`${password}x`);
  await confirmation.fill(password);
  await page.getByRole('button', { name: 'Crear cuenta', exact: true }).click();
  assert.equal(report.registrationRequests, 0);
  assert.equal(await confirmation.evaluate((input) => input.validity.customError), true);
  await first.fill(password);
  await page.getByRole('button', { name: 'Mostrar contraseñas' }).click();
  await expect(first).toHaveAttribute('type', 'text');
  await expect(confirmation).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Ocultar contraseñas' }).click();
  const response = page.waitForResponse(
    (r) => r.url() === `${base}/api/registro` && r.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Crear cuenta', exact: true }).click();
  assert.equal((await response).status(), 202);
  await expect(page.getByRole('status')).toContainText('Registro recibido.');
  await expect(page.getByRole('status')).toBeFocused();
  await expect(first).toHaveCount(0);
  assert.equal(report.registrationRequests, 1);
  await page.screenshot({ path: `${output}/success-320.png`, fullPage: true });
  assert.equal(
    (await context.cookies()).filter((cookie) => cookie.name.includes('session_token')).length,
    0,
  );
  await page.getByRole('link', { name: 'Iniciar sesión', exact: true }).click();
  await expect(page).toHaveURL(`${base}/iniciar-sesion`);
  assert.equal(
    (
      await context.request.post(`${base}/api/auth/sign-up/email`, {
        data: {},
        headers: { origin: base },
      })
    ).status(),
    404,
  );
  assert.equal((await context.request.get(`${base}/api/registro`)).status(), 405);
  report.functional = [
    'Keyboard navigation',
    'Password mismatch and correction',
    'Password visibility',
    'Real registration in isolated database',
    'Success focus and password removal',
    'No automatic session',
    'Return to login',
    'Generic signup route blocked',
    'Registration GET denied',
  ];
  assert.ok(report.layouts.every((layout) => layout.violations.length === 0));
  assert.deepEqual(report.errors, []);
  console.log(
    JSON.stringify({
      layouts: report.layouts.length,
      accessibilityViolations: 0,
      errors: 0,
      functional: report.functional.length,
    }),
  );
} finally {
  await writeFile(`${output}/report.json`, JSON.stringify(report, null, 2));
  await browser.close();
  server.kill();
}
