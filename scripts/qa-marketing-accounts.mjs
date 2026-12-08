import { chromium, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  unlinkSync,
} from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { randomBytes, createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import '../apps/marketing/scripts/register-ts.mjs';

const root = process.cwd(),
  directory = mkdtempSync(path.join(tmpdir(), 'codifika-accounts-qa-'));
const base = 'http://127.0.0.1:3098',
  output = path.join(root, 'docs/qa/marketing/accounts');
await mkdir(output, { recursive: true });
Object.assign(process.env, {
  MARKETING_DATA_DIR: path.join(directory, 'auth'),
  CODIFIKA_DATA_DIR: path.join(directory, 'business'),
  CODIFIKA_QA_INBOX_DIR: path.join(directory, 'inbox'),
  MARKETING_ORIGIN: base,
  MARKETING_LOCAL_MODE: 'true',
  MARKETING_AUTH_SECRET: randomBytes(48).toString('hex'),
  MAILGUN_API_KEY: randomBytes(24).toString('hex'),
  MAILGUN_DOMAIN: 'mail.example.com',
  MAILGUN_FROM: 'access@mail.example.com',
  MARKETING_SEND_ENABLED: 'false',
});
for (const name of ['auth', 'business', 'inbox']) mkdirSync(path.join(directory, name));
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
const password = randomBytes(24).toString('base64url');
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
    '--import',
    pathToFileURL(path.join(root, 'scripts/qa-marketing-inbox.mjs')).href,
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
let serverDiagnostics = '';
for (const stream of [server.stdout, server.stderr])
  stream.on('data', (chunk) => {
    serverDiagnostics = (serverDiagnostics + chunk.toString()).slice(-4000);
  });
const report = {
  isolatedData: true,
  simulatedMailProvider: true,
  realEmailsSent: 0,
  layouts: [],
  checks: [],
  pageErrors: [],
  consoleErrors: [],
};
const context = await browser.newContext({ reducedMotion: 'reduce' });
const adminContext = await browser.newContext({ reducedMotion: 'reduce' });
let page;
const errors = (page) => {
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('kaspersky-labs.com/'))
      report.consoleErrors.push(message.text());
  });
};
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try {
      ready = (await fetch(base + '/registro', { signal: AbortSignal.timeout(3000) })).ok;
    } catch {}
    if (ready || server.exitCode !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  assert(
    ready,
    'Isolated QA server did not start: ' +
      serverDiagnostics.replace(/https?:\/\/\S+/g, '[URL omitted]'),
  );
  page = await context.newPage();
  errors(page);
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [320, 568],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto(base + '/registro', { waitUntil: 'load' });
    await expect(page.getByRole('button', { name: 'Crear cuenta y recibir enlace' })).toBeEnabled();
    assert.equal(await page.locator('input[type="password"]').count(), 0);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert(
      await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight),
      `Registration requires scrolling at ${width}x${height}`,
    );
    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    assert.equal(axe.violations.length, 0);
    await page.screenshot({ path: `${output}/registration-${width}.png`, fullPage: true });
    report.layouts.push({
      view: 'registration',
      width,
      height,
      axeViolations: 0,
      noOverflow: true,
    });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByLabel('Nombre completo').fill('QA Asesor nuevo');
  await page.getByLabel('Correo corporativo').fill('advisor@example.com');
  await page.getByRole('button', { name: 'Crear cuenta y recibir enlace' }).click();
  await expect(page.getByRole('status')).toContainText('Revisa tu correo');
  const snapshot = JSON.parse(
    readFileSync(
      path.join(
        directory,
        'inbox',
        createHash('sha256').update('advisor@example.com').digest('hex') + '.json',
      ),
      'utf8',
    ),
  );
  assert(snapshot.trackingDisabled);
  assert.equal((await context.request.get(base + '/api/workspace')).status(), 401);
  const signed = await adminContext.request.post(base + '/api/auth/sign-in/email', {
    headers: { Origin: base },
    data: { email: 'admin@example.com', password },
  });
  assert(signed.ok(), 'Isolated administrator login failed');
  let accounts = await (await adminContext.request.get(base + '/api/usuarios')).json();
  assert(
    accounts.accounts.some(
      (account) => account.email === 'advisor@example.com' && !account.emailVerified,
    ),
  );
  await page.goto(snapshot.url, { waitUntil: 'load' });
  await expect(page.getByRole('heading', { name: 'Hola, QA.' })).toBeVisible();
  assert.equal(await page.getByRole('button', { name: 'Usuarios', exact: true }).count(), 0);
  assert.equal((await context.request.get(base + '/api/usuarios')).status(), 403);
  accounts = await (await adminContext.request.get(base + '/api/usuarios')).json();
  assert(
    accounts.accounts.some(
      (account) =>
        account.email === 'advisor@example.com' &&
        account.emailVerified &&
        account.activeSessions > 0,
    ),
  );
  const replayContext = await browser.newContext();
  const replay = await replayContext.request.get(snapshot.url, { maxRedirects: 0 });
  assert(new URL(replay.headers().location).searchParams.has('error'));
  await replayContext.close();
  assert.equal(
    (
      await context.request.post(base + '/api/registro', {
        headers: { Origin: base },
        data: { name: 'Invalid', email: 'invalid' },
      })
    ).status(),
    400,
  );
  const adminPage = await adminContext.newPage();
  errors(adminPage);
  await adminPage.goto(base + '/', { waitUntil: 'load' });
  await adminPage.getByRole('button', { name: 'Usuarios', exact: true }).click();
  await expect(adminPage.getByRole('heading', { name: 'Usuarios y acceso' })).toBeVisible();
  await expect(
    adminPage.getByRole('cell', { name: 'advisor@example.com', exact: false }).first(),
  ).toBeVisible();
  for (const [name, width, height] of [
    ['desktop', 1440, 1000],
    ['mobile', 390, 844],
  ]) {
    await adminPage.setViewportSize({ width, height });
    assert(await adminPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const axe = await new AxeBuilder({ page: adminPage })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    assert.equal(axe.violations.length, 0);
    await adminPage.screenshot({ path: `${output}/admin-${name}.png`, fullPage: true });
    report.layouts.push({ view: 'admin-users', width, height, axeViolations: 0, noOverflow: true });
  }
  await adminPage
    .getByRole('searchbox', { name: 'Buscar usuarios por nombre o correo' })
    .fill('not-found');
  await expect(adminPage.getByText('No hay usuarios con esos criterios.')).toBeVisible();
  report.checks.push(
    'Registration sends confirmation through isolated inbox without credentials',
    'No access before confirmation',
    'Confirmation signs in directly as advisor',
    'Token replay rejected',
    'Admin sees pending, confirmed, sessions and attempts',
    'Advisor cannot view account directory',
    'Responsive account view, accessible search and empty state',
  );
  assert.equal(report.pageErrors.length, 0);
  assert.equal(report.consoleErrors.length, 0);
} finally {
  await writeFile(`${output}/report.json`, JSON.stringify(report, null, 2) + '\n');
  await browser.close();
  server.kill();
  // Exact files in this test's newly created inbox only; no recursive deletion.
  for (const file of readdirSync(path.join(directory, 'inbox')))
    unlinkSync(path.join(directory, 'inbox', file));
}
console.log(
  JSON.stringify({
    checks: report.checks.length,
    layouts: report.layouts.length,
    simulatedMailProvider: true,
    realEmailsSent: 0,
    errors: report.pageErrors.length + report.consoleErrors.length,
  }),
);
