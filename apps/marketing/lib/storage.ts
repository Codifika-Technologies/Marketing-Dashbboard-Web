import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
export function assertNotPublic(directory: string, additionalPublicPaths: string[] = []) {
  for (const publicPath of [
    path.resolve(process.cwd(), 'public'),
    path.resolve(process.cwd(), '../../public'),
    ...additionalPublicPaths,
  ]) {
    const relative = path.relative(publicPath, directory);
    if (
      !relative ||
      (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
    )
      throw new Error('Private storage required');
  }
}
export function privateDirectory() {
  const directory = path.resolve(
    /*turbopackIgnore: true*/ process.env.MARKETING_DATA_DIR || path.join(process.cwd(), '.data'),
  );
  assertNotPublic(directory);
  const publicPath = path.resolve(process.cwd(), 'public');
  const relative = path.relative(publicPath, directory);
  if (
    !relative ||
    (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
  )
    throw new Error('Private storage required');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const resolved = realpathSync(directory);
  assertNotPublic(resolved);
  const check = path.relative(publicPath, resolved);
  if (!check || (!check.startsWith(`..${path.sep}`) && check !== '..' && !path.isAbsolute(check)))
    throw new Error('Private storage required');
  return directory;
}
const state = globalThis as typeof globalThis & { marketingAuthDb?: DatabaseSync };
export function authDatabase() {
  if (!state.marketingAuthDb) {
    state.marketingAuthDb = new DatabaseSync(path.join(privateDirectory(), 'auth.sqlite'));
    state.marketingAuthDb.exec(
      'PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;',
    );
  }
  return state.marketingAuthDb;
}
