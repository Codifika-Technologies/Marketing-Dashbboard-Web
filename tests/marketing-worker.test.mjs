import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';

for (const provider of ['mailgun', 'ses']) {
  for (const enabled of [false, true]) {
    test(`${provider} campaign CLI ${enabled ? 'starts an empty production batch' : 'stops before creating private storage when disabled'}`, () => {
      const directory = mkdtempSync(path.join(tmpdir(), 'codifika-worker-test-'));
      const staff = path.join(directory, 'staff');
      const business = path.join(directory, 'business');
      const secret = randomBytes(48).toString('base64url');
      const apiKey = randomBytes(32).toString('base64url');
      // Any unexpected delivery fails locally; no test may contact the provider.
      const blockNetwork =
        'data:text/javascript,' +
        encodeURIComponent(
          'import http from "node:http"; import https from "node:https"; import {syncBuiltinESMExports} from "node:module"; const block=()=>{throw new Error("Unexpected network access")}; globalThis.fetch=block; http.request=block; https.request=block; syncBuiltinESMExports();',
        );
      try {
        const result = spawnSync(
          process.execPath,
          ['--import', blockNetwork, 'scripts/campaign-worker.mjs', '--once'],
          {
            cwd: path.resolve('apps/marketing'),
            env: {
              ...process.env,
              NODE_ENV: 'production',
              MARKETING_ORIGIN: 'https://marketing.example.com',
              MARKETING_LOCAL_MODE: 'false',
              MARKETING_AUTH_SECRET: secret,
              MARKETING_DATA_DIR: staff,
              CODIFIKA_DATA_DIR: business,
              MARKETING_SEND_ENABLED: String(enabled),
              MARKETING_EMAIL_PROVIDER: provider,
              AWS_REGION: 'us-east-2',
              AWS_ACCESS_KEY_ID: randomBytes(10).toString('hex').toUpperCase(),
              AWS_SECRET_ACCESS_KEY: randomBytes(30).toString('base64'),
              AWS_SESSION_TOKEN: '',
              SES_DOMAIN: 'marketing.codifika.net',
              SES_FEEDBACK_EMAIL: '',
              SES_SENDER_MODE: 'mapped',
              SES_SENDER_MAP: JSON.stringify({ 'login@example.test': 'qa@marketing.codifika.net' }),
              MAILGUN_API_KEY: apiKey,
              MAILGUN_DOMAIN: 'campaigns.example.com',
              MAILGUN_FROM: 'sender@campaigns.example.com',
            },
            encoding: 'utf8',
            timeout: 20000,
            windowsHide: true,
          },
        );
        const output = `${result.stdout}${result.stderr}`;
        assert.equal(result.error, undefined);
        assert.equal(result.status, enabled ? 0 : 1);
        assert.match(
          output,
          enabled ? /Destinatarios procesados: 0\./ : /El proceso está detenido/,
        );
        assert.ok(!output.includes('ERR_MODULE_NOT_FOUND'));
        assert.ok(!output.includes(secret));
        assert.ok(!output.includes(apiKey));
        assert.equal(existsSync(path.join(staff, 'auth.sqlite')), enabled);
        assert.equal(existsSync(path.join(business, 'codifika.sqlite')), enabled);
      } finally {
        assert.equal(path.dirname(directory), path.resolve(tmpdir()));
        assert.ok(path.basename(directory).startsWith('codifika-worker-test-'));
        rmSync(directory, { recursive: true, force: true });
      }
    });
  }
}
