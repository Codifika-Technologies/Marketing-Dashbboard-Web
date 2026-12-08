import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, realpathSync } from 'node:fs';
import path from 'node:path';

export function dataDirectory() {
  // Runtime private storage is provisioned separately, never traced into a deployment artifact.
  const directory = path.resolve(
    /*turbopackIgnore: true*/ process.env.CODIFIKA_DATA_DIR || path.join(process.cwd(), '.data'),
  );
  // Keep local customer data outside public assets, including when QA overrides the path.
  const publicDirectory = realpathSync(path.join(process.cwd(), 'public'));
  function assertPrivate(candidate: string) {
    const relative = path.relative(publicDirectory, candidate);
    if (
      !relative ||
      (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
    )
      throw new Error('Invalid private data directory');
  }
  assertPrivate(directory);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  // Also reject junctions/symlinks into public and case variations on Windows.
  assertPrivate(realpathSync(directory));
  return directory;
}

const state = globalThis as typeof globalThis & { codifikaDatabase?: DatabaseSync };
export function getDatabase() {
  if (state.codifikaDatabase) return state.codifikaDatabase;
  const database = new DatabaseSync(path.join(dataDirectory(), 'codifika.sqlite'));
  database.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS sales_agents (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0,
      booking_url TEXT, capacity INTEGER NOT NULL DEFAULT 100, last_assigned_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS sales_requests (
      id TEXT PRIMARY KEY, submission_id TEXT UNIQUE NOT NULL, fingerprint TEXT NOT NULL,
      user_id TEXT, kind TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL,
      company TEXT NOT NULL, solution TEXT NOT NULL, message TEXT NOT NULL,
      agent_id TEXT REFERENCES sales_agents(id), status TEXT NOT NULL,
      created_at TEXT NOT NULL, consent_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sales_requests_owner ON sales_requests(user_id, created_at);
    CREATE INDEX IF NOT EXISTS sales_requests_agent ON sales_requests(agent_id, status);
    CREATE TABLE IF NOT EXISTS request_rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires_at INTEGER NOT NULL);
  `);
  state.codifikaDatabase = database;
  return database;
}
