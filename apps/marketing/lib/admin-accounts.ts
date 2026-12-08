import { advisors, type Actor } from './auth';
import { accessDatabase, type RegistrationOutcome } from './account-access';
import { actorFor, failure, HttpError, privateHeaders } from './security';

export type AccountRow = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  registeredAt: string;
  lastLoginAt: string | null;
  activeSessions: number;
  role: 'admin' | 'advisor';
  enabled: boolean;
};
export type AccountsSnapshot = {
  stats: { registered: number; verified: number; sessions: number; attemptsToday: number };
  total: number;
  page: number;
  pages: number;
  accounts: AccountRow[];
  attempts: { id: string; email: string | null; outcome: RegistrationOutcome; createdAt: string }[];
};

export function readAccounts(actor: Actor, search = '', page = 1): AccountsSnapshot {
  if (actor.role !== 'admin')
    throw new HttpError(403, 'Esta vista está disponible para administradores.');
  if (search.length > 80 || !Number.isSafeInteger(page) || page < 1 || page > 10000)
    throw new HttpError(400, 'Revisa los filtros de usuarios.');
  const db = accessDatabase();
  const now = Date.now();
  const roster = advisors();
  // Better Auth's SQLite adapter persists dates as ISO text; support numeric legacy dates too.
  const milliseconds = (column: string) =>
    `CASE WHEN typeof(${column}) IN ('integer','real') THEN ${column} ELSE ROUND((julianday(${column})-2440587.5)*86400000) END`;
  const records = `WITH records AS (
    SELECT u.id,u.name,u.email,u.emailVerified AS verified,${milliseconds('u.createdAt')} AS registeredAt,
      a.last_login_at AS lastLoginAt,
      (SELECT COUNT(*) FROM session s WHERE s.userId=u.id AND ${milliseconds('s.expiresAt')}>?) AS activeSessions
    FROM user u LEFT JOIN marketing_account_activity a ON a.user_id=u.id
    UNION ALL
    SELECT 'pending:'||p.email,p.name,p.email,0,p.created_at,NULL,0
    FROM marketing_registrations p WHERE NOT EXISTS(SELECT 1 FROM user u WHERE u.email=p.email)
  )`;
  const pattern = `%${search.trim().replace(/[\\%_]/g, '\\$&')}%`;
  const filter = " WHERE name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\'";
  const { total } = db
    .prepare(records + ' SELECT COUNT(*) AS total FROM records' + filter)
    .get(now, pattern, pattern) as { total: number };
  const rows = db
    .prepare(
      records +
        ' SELECT * FROM records' +
        filter +
        ' ORDER BY registeredAt DESC,email ASC LIMIT 50 OFFSET ?',
    )
    .all(now, pattern, pattern, (page - 1) * 50) as unknown as {
    id: string;
    name: string;
    email: string;
    verified: number;
    registeredAt: number;
    lastLoginAt: number | null;
    activeSessions: number;
  }[];
  const count = (sql: string, ...args: (number | string)[]) =>
    (db.prepare(sql).get(...args) as { count: number }).count;
  return {
    stats: {
      registered: count(records + ' SELECT COUNT(*) AS count FROM records', now),
      verified: count('SELECT COUNT(*) AS count FROM user WHERE emailVerified=1'),
      sessions: count(
        `SELECT COUNT(DISTINCT userId) AS count FROM session WHERE ${milliseconds('expiresAt')}>?`,
        now,
      ),
      attemptsToday: count(
        'SELECT COUNT(*) AS count FROM marketing_registration_events WHERE created_at>?',
        now - 24 * 60 * 60 * 1000,
      ),
    },
    total,
    page,
    pages: Math.max(1, Math.ceil(total / 50)),
    accounts: rows.map((row) => {
      const configured = roster.find((entry) => entry.email === row.email);
      return {
        id: row.id,
        name: row.name,
        email: row.email,
        emailVerified: Boolean(row.verified),
        registeredAt: new Date(row.registeredAt).toISOString(),
        lastLoginAt: row.lastLoginAt ? new Date(row.lastLoginAt).toISOString() : null,
        activeSessions: row.activeSessions,
        role: configured?.role || 'advisor',
        enabled: configured ? configured.enabled : Boolean(row.verified),
      };
    }),
    attempts: (
      db
        .prepare(
          'SELECT id,email,outcome,created_at AS createdAt FROM marketing_registration_events WHERE created_at>? ORDER BY created_at DESC,id DESC LIMIT 50',
        )
        .all(now - 30 * 24 * 60 * 60 * 1000) as unknown as {
        id: string;
        email: string | null;
        outcome: RegistrationOutcome;
        createdAt: number;
      }[]
    ).map((event) => ({ ...event, createdAt: new Date(event.createdAt).toISOString() })),
  };
}

export async function handleAccounts(request: Request) {
  try {
    const actor = await actorFor(request);
    const url = new URL(request.url);
    return Response.json(
      readAccounts(
        actor,
        url.searchParams.get('q') || '',
        Number(url.searchParams.get('page') || '1'),
      ),
      { headers: privateHeaders },
    );
  } catch (error) {
    return failure(error);
  }
}
