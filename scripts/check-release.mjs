import { execFileSync } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

const files = execFileSync(
  'git',
  ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
  { encoding: 'utf8' },
)
  .split('\0')
  .filter(Boolean);
const findings = [];
let scanned = 0;
const secret =
  /\bgh[pousr]_[A-Za-z0-9_]{24,}|\bsk-[A-Za-z0-9_-]{24,}|\bAKIA[A-Z0-9]{16}\b|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|(?:api_key|client_secret)\s*[:=]\s*["'][^"'\n]{12,}["']/i;
for (const file of files) {
  const normalized = file.replaceAll('\\', '/');
  if (
    /(?:^|\/)(?:\.data|node_modules|\.next)(?:\/|$)|(?:^|\/)(?:advisors\.json|agents\.json|ACCESO_LOCAL\.txt|auth-secret)$|\.(?:sqlite(?:-wal|-shm)?|db|pem|key)$/.test(
      normalized,
    ) ||
    (/(?:^|\/)\.env/.test(normalized) &&
      !normalized.endsWith('/.env.example') &&
      normalized !== '.env.example')
  )
    findings.push({ file, reason: 'Private runtime file must not be committed' });
  if (!/\.(?:[cm]?[jt]sx?|json|css|svg|md|ya?ml|example|eml)$/.test(file)) continue;
  let source;
  try {
    source = await readFile(file, 'utf8');
  } catch (error) {
    // The working tree can intentionally remove a file still present in the Git index.
    if (error.code === 'ENOENT') continue;
    throw error;
  }
  scanned++;
  const lines = source.split('\n');
  lines.forEach((line, index) => {
    if (secret.test(line))
      findings.push({ file, line: index + 1, reason: 'Potential secret; value redacted' });
  });
}
let traces = 0;
async function inspectTraces(directory) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  for (const entry of entries) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) await inspectTraces(file);
    else if (entry.name.endsWith('.nft.json')) {
      traces++;
      const trace = JSON.parse(await readFile(file, 'utf8'));
      if (
        (trace.files || []).some((reference) =>
          /(?:^|[\\/])\.data(?:[\\/]|$)|auth-secret|advisors\.json|ACCESO_LOCAL/.test(reference),
        )
      )
        findings.push({ file, reason: 'Private data in deployment trace' });
    }
  }
}
await inspectTraces('apps/marketing/.next/server');
console.log(JSON.stringify({ files: files.length, scanned, traces, findings }, null, 2));
if (findings.length) process.exitCode = 1;
