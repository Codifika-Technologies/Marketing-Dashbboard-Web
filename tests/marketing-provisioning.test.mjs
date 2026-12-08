import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

test('advisor CLI creates an allowlisted local account without resetting users or exposing input', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'codifika-provision-test-'));
  const cwd = path.resolve('apps/marketing');
  const email = 'advisor@example.com';
  const password = randomBytes(24).toString('base64url');
  const env = {
    ...process.env,
    NODE_ENV: 'development',
    MARKETING_ORIGIN: 'http://127.0.0.1:3004',
    MARKETING_DATA_DIR: directory,
    MARKETING_AUTH_SECRET: randomBytes(48).toString('base64url'),
  };
  writeFileSync(
    path.join(directory, 'advisors.json'),
    JSON.stringify([
      { email, name: 'QA Advisor', agentId: 'qa-advisor', role: 'advisor', enabled: true },
    ]),
  );
  function run(input, overrides = {}) {
    const result = spawnSync(process.execPath, ['scripts/create-advisor.mjs'], {
      cwd,
      env: { ...env, ...overrides },
      input: JSON.stringify(input),
      encoding: 'utf8',
      timeout: 20000,
      windowsHide: true,
    });
    assert.ok(!`${result.stdout}${result.stderr}`.includes(password));
    return result.status;
  }
  let db;
  try {
    assert.equal(run({ email, password }), 0);
    db = new DatabaseSync(path.join(directory, 'auth.sqlite'), { readOnly: true });
    const before = db
      .prepare('SELECT id, password FROM account WHERE providerId=?')
      .get('credential');
    assert.ok(before?.password);
    assert.notEqual(before.password, password);
    assert.equal(run({ email, password: `${password}new` }), 1);
    assert.deepEqual(
      db.prepare('SELECT id, password FROM account WHERE providerId=?').get('credential'),
      before,
    );
    assert.equal(run({ email: 'outsider@example.com', password }), 1);
    assert.equal(
      run(
        { email, password },
        { NODE_ENV: 'production', MARKETING_ORIGIN: 'https://marketing.example.com' },
      ),
      1,
    );
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM user').get().n, 1);
  } finally {
    db?.close();
    assert.equal(path.dirname(directory), path.resolve(tmpdir()));
    assert.ok(path.basename(directory).startsWith('codifika-provision-test-'));
    rmSync(directory, { recursive: true, force: true });
  }
});
