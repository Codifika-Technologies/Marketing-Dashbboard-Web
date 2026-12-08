import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTypescript from 'eslint-config-next/typescript';
export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  { settings: { next: { rootDir: 'apps/marketing/' } } },
  globalIgnores([
    '.next/**',
    '**/.next/**',
    'node_modules/**',
    '.npm-cache/**',
    'tmp/**',
    'docs/qa/**',
    'scripts/**',
    'tests/**',
    'next-env.d.ts',
  ]),
]);
