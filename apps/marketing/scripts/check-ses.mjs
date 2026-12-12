import './register-ts.mjs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadEnvFile } from 'node:process';

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
try {
  if (!args.includes('--no-env-file')) loadEnvFile(path.join(project, '.env.local'));
} catch (error) {
  if (error.code !== 'ENOENT') {
    console.error('No se pudo leer la configuración privada local.');
    process.exitCode = 1;
  }
}

if (!process.exitCode) {
  try {
    if (
      args.some((arg) => arg.startsWith('--') && !['--readiness', '--no-env-file'].includes(arg)) ||
      args.filter((arg) => !arg.startsWith('--')).length > 1
    )
      throw new Error('Invalid arguments');
    const { sesReadiness } = await import('../lib/ses-readiness.ts');
    const report = sesReadiness(args.find((arg) => !arg.startsWith('--')));
    console.log(JSON.stringify(report, null, 2));
    if (
      !report.configured ||
      report.accountMapped === false ||
      (args.includes('--readiness') && !report.localConfigurationComplete)
    )
      process.exitCode = 1;
  } catch {
    console.error('No se pudo comprobar la configuración local de SES. No se enviaron correos.');
    process.exitCode = 1;
  }
}
