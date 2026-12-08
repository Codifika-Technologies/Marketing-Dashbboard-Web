// Test transport used only by the isolated loopback QA server; never a production mail adapter.
import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
const origin = new URL(process.env.MARKETING_ORIGIN || 'https://invalid.example');
if (!['127.0.0.1', 'localhost'].includes(origin.hostname) || !process.env.CODIFIKA_QA_INBOX_DIR)
  throw new Error('The isolated QA inbox requires loopback and a private temporary directory.');
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, options) => {
  if (!String(input).startsWith('https://api.mailgun.net/')) return originalFetch(input, options);
  const email = options.body.get('to');
  if (!email?.endsWith('@example.com'))
    throw new Error('QA refuses non-fictional mail recipients.');
  const url = options.body.get('text')?.match(/^https?:\/\/\S+$/m)?.[0];
  if (!url) throw new Error('Missing QA access link.');
  const target = path.join(
    process.env.CODIFIKA_QA_INBOX_DIR,
    createHash('sha256').update(email).digest('hex') + '.json',
  );
  writeFileSync(
    target,
    JSON.stringify({ url, trackingDisabled: options.body.get('o:tracking') === 'no' }),
    { mode: 0o600 },
  );
  return Response.json({ id: 'isolated-qa-only' });
};
