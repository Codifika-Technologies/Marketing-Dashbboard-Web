import { chromium, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';
import '../apps/marketing/scripts/register-ts.mjs';
const root = process.cwd(),
  directory = mkdtempSync(path.join(tmpdir(), 'codifika-approval-qa-'));
const base = 'http://127.0.0.1:3098',
  output = path.join(root, 'docs/qa/marketing/accounts');
await mkdir(output, { recursive: true });
Object.assign(process.env, {
  MARKETING_DATA_DIR: path.join(directory, 'auth'),
  CODIFIKA_DATA_DIR: path.join(directory, 'business'),
  MARKETING_ORIGIN: base,
  MARKETING_LOCAL_MODE: 'true',
  MARKETING_AUTH_SECRET: randomBytes(48).toString('hex'),
  MARKETING_SEND_ENABLED: 'false',
});
delete process.env.MAILGUN_API_KEY;
for (const name of ['auth', 'business']) mkdirSync(path.join(directory, name));
writeFileSync(
  path.join(directory, 'auth/advisors.json'),
  JSON.stringify([
    {
      email: 'admin@example.com',
      name: 'QA Administrador',
      agentId: 'qa-admin',
      role: 'admin',
      enabled: true,
    },
  ]),
);
writeFileSync(path.join(directory, 'business/agents.json'), '[]');
process.chdir(path.join(root, 'apps/marketing'));
const { getAuth, createMarketingAuth } = await import('../apps/marketing/lib/auth.ts');
await getAuth();
const password = randomBytes(24).toString('hex');
await createMarketingAuth(true).api.signUpEmail({
  body: { email: 'admin@example.com', name: 'QA Administrador', password },
});
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || chromium.executablePath(),
});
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
    env: { ...process.env, NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);
let diagnostics = '';
for (const stream of [server.stdout, server.stderr])
  stream.on('data', (c) => {
    diagnostics = (diagnostics + c.toString()).slice(-4000);
  });
const report = {
  isolatedData: true,
  realEmailsSent: 0,
  layouts: [],
  checks: [],
  pageErrors: [],
  consoleErrors: [],
};
const context = await browser.newContext({ reducedMotion: 'reduce' }),
  adminContext = await browser.newContext({ reducedMotion: 'reduce' });
const watch = (page) => {
  page.on('pageerror', (e) => report.pageErrors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('kaspersky-labs.com/'))
      report.consoleErrors.push(m.text());
  });
};
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try {
      ready = (await fetch(base + '/registro', { signal: AbortSignal.timeout(3000) })).ok;
    } catch {}
    if (ready || server.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  assert(ready, 'Isolated server failed: ' + diagnostics.replace(/https?:\/\/\S+/g, '[URL]'));
  const page = await context.newPage();
  watch(page);
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [320, 568],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto(base + '/registro', { waitUntil: 'load' });
    await expect(page.getByRole('button', { name: 'Crear cuenta', exact: true })).toBeEnabled();
    assert.equal(await page.locator('input[type="password"]').count(), 2);
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'Horizontal overflow',
    );
    assert(
      await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight),
      'Registration scrolls at ' + width + 'x' + height,
    );
    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    assert.equal(axe.violations.length, 0, JSON.stringify(axe.violations.map((v) => v.id)));
    await page.screenshot({ path: output + '/registration-' + width + '.png', fullPage: true });
    report.layouts.push({ view: 'registration', width, height, noScroll: true, axeViolations: 0 });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByLabel('Nombre completo').fill('QA Asesor nuevo');
  await page.getByLabel('Correo corporativo').fill('advisor@example.com');
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByLabel('Confirmar contraseña').fill(password);
  await page.getByRole('button', { name: 'Crear cuenta', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('pendiente');
  assert.equal((await context.request.get(base + '/api/workspace')).status(), 401);
  const pending = await context.request.post(base + '/api/auth/sign-in/email', {
    headers: { Origin: base },
    data: { email: 'advisor@example.com', password },
  });
  assert.equal(pending.status(), 403);
  report.checks.push(
    'Registration creates a pending account; correct password cannot bypass approval',
  );
  assert(
    (
      await adminContext.request.post(base + '/api/auth/sign-in/email', {
        headers: { Origin: base },
        data: { email: 'admin@example.com', password },
      })
    ).ok(),
  );
  const adminPage = await adminContext.newPage();
  watch(adminPage);
  await adminPage.goto(base);
  await adminPage.getByRole('button', { name: 'Usuarios', exact: true }).click();
  await expect(adminPage.getByRole('heading', { name: 'Usuarios y acceso' })).toBeVisible();
  await expect(
    adminPage.getByRole('button', { name: 'Aprobar acceso de QA Asesor nuevo', exact: true }),
  ).toBeVisible();
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ]) {
    await adminPage.setViewportSize({ width, height });
    const axe = await new AxeBuilder({ page: adminPage })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    assert.equal(axe.violations.length, 0, JSON.stringify(axe.violations.map((v) => v.id)));
    assert(await adminPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await adminPage.screenshot({ path: output + '/directory-' + width + '.png', fullPage: true });
    report.layouts.push({ view: 'directory', width, height, axeViolations: 0 });
  }
  await adminPage.setViewportSize({ width: 1440, height: 900 });
  await adminPage
    .getByRole('button', { name: 'Aprobar acceso de QA Asesor nuevo', exact: true })
    .click();
  await expect(adminPage.getByRole('status')).toContainText('Acceso aprobado');
  await page.goto(base + '/iniciar-sesion');
  await page.getByLabel('Correo corporativo').fill('advisor@example.com');
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Acceder a mi espacio' }).click();
  await expect(page.getByRole('heading', { name: 'Hola, QA.' })).toBeVisible();
  assert.equal(await page.getByRole('button', { name: 'Usuarios', exact: true }).count(), 0);
  assert.equal((await context.request.get(base + '/api/usuarios')).status(), 403);
  report.checks.push(
    'Admin approval through UI enables advisor login; advisor cannot manage users',
  );
  await adminPage
    .getByRole('button', { name: 'Suspender acceso de QA Asesor nuevo', exact: true })
    .click();
  await expect(adminPage.getByRole('status')).toContainText('Acceso suspendido');
  assert.equal((await context.request.get(base + '/api/workspace')).status(), 401);
  report.checks.push('Admin suspension revokes the existing advisor session');
  assert.equal(
    (
      await context.request.post(base + '/api/auth/sign-up/email', {
        headers: { Origin: base },
        data: { email: 'outsider@example.com', name: 'Outsider', password },
      })
    ).status(),
    404,
  );
  assert.equal(
    (
      await context.request.post(base + '/api/auth/sign-in/magic-link', {
        headers: { Origin: base },
        data: { email: 'advisor@example.com' },
      })
    ).status(),
    404,
  );
  report.checks.push('Generic sign-up and email-link routes remain closed');
  assert.deepEqual(report.pageErrors, []);
  assert.deepEqual(report.consoleErrors, []);
  await writeFile(output + '/report.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
  server.kill();
  await new Promise((r) => {
    if (server.exitCode !== null) return r();
    server.once('exit', r);
    setTimeout(r, 5000);
  });
}
