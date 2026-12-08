import { createHash, randomUUID } from 'node:crypto';
import { authDatabase } from './storage';
import { validEmail } from './email';
import type { Advisor } from './auth';

export type RegistrationOutcome =
  'link_requested' | 'invalid_input' | 'rate_limited' | 'delivery_failed' | 'bot_blocked';

export function accessDatabase() {
  const db = authDatabase();
  db.exec(`
    CREATE TABLE IF NOT EXISTS marketing_registrations(
      email TEXT PRIMARY KEY,name TEXT NOT NULL,created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS marketing_registration_events(
      id TEXT PRIMARY KEY,email TEXT,outcome TEXT NOT NULL,created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS marketing_registration_events_date ON marketing_registration_events(created_at);
    CREATE TABLE IF NOT EXISTS marketing_account_activity(
      user_id TEXT PRIMARY KEY,last_login_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS marketing_access_mail_limits(
      key TEXT PRIMARY KEY,count INTEGER NOT NULL,expires_at INTEGER NOT NULL
    );
  `);
  return db;
}

export function pendingRegistration(email: string) {
  return accessDatabase()
    .prepare('SELECT email,name FROM marketing_registrations WHERE email=?')
    .get(email.trim().toLowerCase()) as { email: string; name: string } | undefined;
}

export function rememberRegistration(account: { email: string; name: string }) {
  const db = accessDatabase();
  db.prepare(
    'DELETE FROM marketing_registrations WHERE created_at<? AND NOT EXISTS(SELECT 1 FROM user WHERE user.email=marketing_registrations.email)',
  ).run(Date.now() - 30 * 24 * 60 * 60 * 1000);
  db.prepare('INSERT INTO marketing_registrations VALUES(?,?,?) ON CONFLICT(email) DO NOTHING').run(
    account.email,
    account.name,
    Date.now(),
  );
}

export function recordRegistration(outcome: RegistrationOutcome, email?: unknown) {
  const normalized = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const safeEmail = normalized.length <= 254 && validEmail(normalized) ? normalized : null;
  const db = accessDatabase();
  db.prepare('DELETE FROM marketing_registration_events WHERE created_at<?').run(
    Date.now() - 30 * 24 * 60 * 60 * 1000,
  );
  db.prepare('INSERT INTO marketing_registration_events VALUES(?,?,?,?)').run(
    randomUUID(),
    safeEmail,
    outcome,
    Date.now(),
  );
  db.exec(
    'DELETE FROM marketing_registration_events WHERE id IN (SELECT id FROM marketing_registration_events ORDER BY created_at DESC,id DESC LIMIT -1 OFFSET 5000)',
  );
}

export function reserveAccessEmail(email: string) {
  const db = accessDatabase();
  const now = Date.now();
  db.prepare('DELETE FROM marketing_access_mail_limits WHERE expires_at<?').run(now);
  for (const [key, maximum] of [
    ['global', 100],
    [createHash('sha256').update(email).digest('hex'), 5],
  ] as const) {
    const row = db
      .prepare(
        `INSERT INTO marketing_access_mail_limits VALUES(?,1,?)
      ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count`,
      )
      .get(key, now + 15 * 60 * 1000) as { count: number };
    if (row.count > maximum) throw new Error('Access email limit reached');
  }
}

export type AccessUser = { id: string; name: string; email: string; emailVerified: boolean };

export function memberAgentId(userId: string) {
  return `member-${createHash('sha256').update(userId).digest('hex').slice(0, 32)}`;
}

export function resolveAccount(user: AccessUser, roster: readonly Advisor[]): Advisor | null {
  const existing = roster.find((advisor) => advisor.email === user.email.toLowerCase());
  // A disabled legacy entry must never regain access through public registration.
  if (existing) return existing.enabled ? existing : null;
  if (!user.emailVerified) return null;
  return {
    email: user.email.toLowerCase(),
    name: user.name,
    agentId: memberAgentId(user.id),
    role: 'advisor',
    enabled: true,
  };
}

export function loginIdentity(email: string, roster: readonly Advisor[]) {
  const legacy = roster.find((advisor) => advisor.email === email);
  if (legacy) return legacy.enabled ? { email, name: legacy.name } : null;
  const pending = pendingRegistration(email);
  if (pending) return pending;
  const user = authDatabase().prepare('SELECT email,name FROM user WHERE email=?').get(email);
  return (user as { email: string; name: string } | undefined) || null;
}

export function recordAccountLogin(userId: string) {
  accessDatabase()
    .prepare(
      `INSERT INTO marketing_account_activity VALUES(?,?)
    ON CONFLICT(user_id) DO UPDATE SET last_login_at=excluded.last_login_at`,
    )
    .run(userId, Date.now());
}
