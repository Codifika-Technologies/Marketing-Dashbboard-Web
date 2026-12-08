import { advisors, type Actor } from './auth';
import { randomUUID } from 'node:crypto';
import {
  accessDatabase,
  accountStatus,
  type AccessStatus,
  type RegistrationOutcome,
} from './account-access';
import {
  actorFor,
  checkOrigin,
  failure,
  HttpError,
  json,
  privateHeaders,
  rateLimit,
} from './security';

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
  accessStatus: AccessStatus;
  hasPassword: boolean;
  canReview: boolean;
};
export type AccountsSnapshot = {
  stats: { registered: number; pending: number; sessions: number; attemptsToday: number };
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
      (SELECT COUNT(*) FROM session s WHERE s.userId=u.id AND ${milliseconds('s.expiresAt')}>?) AS activeSessions,
      EXISTS(SELECT 1 FROM account c WHERE c.userId=u.id AND c.providerId='credential' AND length(c.password)>0) AS hasPassword
    FROM user u LEFT JOIN marketing_account_activity a ON a.user_id=u.id
    UNION ALL
    SELECT 'pending:'||p.email,p.name,p.email,0,p.created_at,NULL,0,0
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
    hasPassword: number;
  }[];
  const count = (sql: string, ...args: (number | string)[]) =>
    (db.prepare(sql).get(...args) as { count: number }).count;
  return {
    stats: {
      registered: count(records + ' SELECT COUNT(*) AS count FROM records', now),
      pending: count(
        `SELECT COUNT(*) AS count FROM user u
        LEFT JOIN marketing_account_approvals p ON p.user_id=u.id
        WHERE NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE json_extract(j.value,'$.email')=u.email AND json_extract(j.value,'$.enabled')=0)
        AND (p.status='pending' OR (p.status IS NULL AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE json_extract(j.value,'$.email')=u.email AND json_extract(j.value,'$.enabled')=1)))`,
        JSON.stringify(roster),
        JSON.stringify(roster),
      ),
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
      const status = accountStatus(row, roster);
      return {
        id: row.id,
        name: row.name,
        email: row.email,
        emailVerified: Boolean(row.verified),
        registeredAt: new Date(row.registeredAt).toISOString(),
        lastLoginAt: row.lastLoginAt ? new Date(row.lastLoginAt).toISOString() : null,
        activeSessions: row.activeSessions,
        role: configured?.role || 'advisor',
        enabled: status === 'approved',
        accessStatus: status,
        hasPassword: Boolean(row.hasPassword),
        canReview:
          row.id !== actor.userId &&
          configured?.role !== 'admin' &&
          configured?.enabled !== false &&
          Boolean(row.hasPassword),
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

export function reviewAccount(actor: Actor, input: Record<string, unknown>) {
  if (actor.role !== 'admin')
    throw new HttpError(403, 'Solo el administrador puede gestionar el acceso.');
  if (
    Object.keys(input).some((key) => !['userId', 'action'].includes(key)) ||
    typeof input.userId !== 'string' ||
    input.userId.length > 128 ||
    !['approve', 'reject', 'suspend'].includes(String(input.action))
  )
    throw new HttpError(400, 'Revisa la solicitud de acceso.');
  const db = accessDatabase();
  const user = db.prepare('SELECT id,email FROM user WHERE id=?').get(input.userId) as
    { id: string; email: string } | undefined;
  if (!user) throw new HttpError(404, 'Usuario no encontrado.');
  const legacy = advisors().find((entry) => entry.email === user.email);
  if (user.id === actor.userId || legacy?.role === 'admin' || legacy?.enabled === false)
    throw new HttpError(403, 'Esta cuenta se administra desde la configuración privada.');
  if (
    !db
      .prepare(
        "SELECT id FROM account WHERE userId=? AND providerId='credential' AND length(password)>0",
      )
      .get(user.id)
  )
    throw new HttpError(409, 'La cuenta necesita una contraseña antes de habilitar el acceso.');
  const status: AccessStatus =
    input.action === 'approve' ? 'approved' : input.action === 'reject' ? 'rejected' : 'suspended';
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      'INSERT INTO marketing_account_approvals VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET status=excluded.status,reviewed_by=excluded.reviewed_by,updated_at=excluded.updated_at',
    ).run(user.id, status, actor.userId, Date.now());
    db.prepare('INSERT INTO marketing_account_reviews VALUES(?,?,?,?,?)').run(
      randomUUID(),
      user.id,
      status,
      actor.userId,
      Date.now(),
    );
    if (status !== 'approved') db.prepare('DELETE FROM session WHERE userId=?').run(user.id);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return {
    message:
      status === 'approved'
        ? 'Acceso aprobado.'
        : status === 'rejected'
          ? 'Solicitud rechazada.'
          : 'Acceso suspendido.',
  };
}

export async function handleAccountReview(request: Request) {
  try {
    checkOrigin(request);
    const actor = await actorFor(request);
    if (actor.role !== 'admin')
      throw new HttpError(403, 'Solo el administrador puede gestionar el acceso.');
    rateLimit(actor);
    return Response.json(reviewAccount(actor, await json(request, 1024)), {
      headers: privateHeaders,
    });
  } catch (error) {
    return failure(error);
  }
}
