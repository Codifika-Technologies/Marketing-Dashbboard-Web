import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { dataDirectory, getDatabase } from './database';
import type { SalesRequestInput } from '../sales-request';

type Agent = { id: string; name: string; bookingUrl: string | null };
export type SavedRequest = {
  id: string;
  kind: string;
  solution: string;
  message: string;
  status: string;
  createdAt: string;
  agentName: string | null;
  bookingUrl: string | null;
};
export class AgentUnavailableError extends Error {}
export class DuplicateRequestError extends Error {}

export function safeBookingUrl(value: unknown): string | null {
  if (!value) return null;
  if (typeof value !== 'string') throw new Error('Invalid booking URL');
  const url = new URL(value);
  const allowed = [
    'calendly.com',
    'outlook.office.com',
    'outlook.office365.com',
    'book.ms',
    'bookings.microsoft.com',
  ];
  if (
    url.protocol !== 'https:' ||
    !allowed.includes(url.hostname) ||
    url.username ||
    url.password ||
    url.port
  )
    throw new Error('Invalid booking provider');
  return url.href;
}

// Private, operator-managed roster. No invented agents or public administration API.
function syncAgents() {
  const file = path.join(dataDirectory(), 'agents.json');
  const source: unknown = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
  if (!Array.isArray(source) || source.length > 100) throw new Error('Invalid agent configuration');
  const agents = source.map((item: unknown) => {
    if (!item || typeof item !== 'object') throw new Error('Invalid agent');
    const row = item as Record<string, unknown>;
    if (
      typeof row.id !== 'string' ||
      !/^[a-z0-9-]{1,64}$/.test(row.id) ||
      typeof row.name !== 'string' ||
      row.name.trim().length < 2 ||
      row.name.length > 100 ||
      typeof row.enabled !== 'boolean'
    )
      throw new Error('Invalid agent');
    const capacity = row.capacity ?? 100;
    if (!Number.isInteger(capacity) || Number(capacity) < 1 || Number(capacity) > 10000)
      throw new Error('Invalid capacity');
    return {
      id: row.id,
      name: row.name.trim(),
      enabled: row.enabled,
      bookingUrl: safeBookingUrl(row.bookingUrl),
      capacity: Number(capacity),
    };
  });
  if (new Set(agents.map((item) => item.id)).size !== agents.length)
    throw new Error('Duplicate agent');
  const db = getDatabase();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('UPDATE sales_agents SET enabled = 0');
    const statement =
      db.prepare(`INSERT INTO sales_agents(id,name,enabled,booking_url,capacity) VALUES(?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,enabled=excluded.enabled,booking_url=excluded.booking_url,capacity=excluded.capacity`);
    for (const agent of agents)
      statement.run(agent.id, agent.name, Number(agent.enabled), agent.bookingUrl, agent.capacity);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

const eligible = `SELECT a.id, a.name, a.booking_url AS bookingUrl, a.last_assigned_at,
 (SELECT COUNT(*) FROM sales_requests r WHERE r.agent_id=a.id AND r.status NOT IN ('closed','won','lost','archived')) AS load
 FROM sales_agents a WHERE a.enabled=1`;
export function listAgents(): Agent[] {
  syncAgents();
  return eligibleAgents().map(({ id, name, bookingUrl }) => ({ id, name, bookingUrl }));
}
// Administrative roster includes enabled agents whose current queue is at capacity.
export function listConfiguredAgents(): Agent[] {
  syncAgents();
  return getDatabase()
    .prepare(
      'SELECT id,name,booking_url AS bookingUrl FROM sales_agents WHERE enabled=1 ORDER BY name',
    )
    .all() as unknown as Agent[];
}
function eligibleAgents() {
  return getDatabase()
    .prepare(
      `${eligible} AND (SELECT COUNT(*) FROM sales_requests r WHERE r.agent_id=a.id AND r.status NOT IN ('closed','won','lost','archived')) < a.capacity ORDER BY load ASC,a.last_assigned_at ASC,a.id ASC`,
    )
    .all() as unknown as Agent[];
}

export function saveSalesRequest(data: SalesRequestInput, userId: string | null) {
  syncAgents();
  const db = getDatabase();
  const fingerprint = createHash('sha256')
    .update(JSON.stringify({ ...data, userId }))
    .digest('hex');
  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db
      .prepare('SELECT id,fingerprint FROM sales_requests WHERE submission_id=?')
      .get(data.submissionId) as { id: string; fingerprint: string } | undefined;
    if (existing) {
      if (existing.fingerprint !== fingerprint) throw new DuplicateRequestError();
      db.exec('COMMIT');
      return requestReceipt(existing.id);
    }
    const agents = eligibleAgents();
    const agent = data.agentId ? agents.find((item) => item.id === data.agentId) : agents[0];
    if (data.agentId && !agent) throw new AgentUnavailableError();
    const id = randomUUID();
    const now = new Date().toISOString();
    const status = !agent
      ? 'pending_assignment'
      : data.kind === 'call' && agent.bookingUrl
        ? 'pending_booking'
        : 'new';
    db.prepare(
      `INSERT INTO sales_requests(id,submission_id,fingerprint,user_id,kind,name,email,company,solution,message,agent_id,status,created_at,consent_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      id,
      data.submissionId,
      fingerprint,
      userId,
      data.kind,
      data.name,
      data.email,
      data.company,
      data.solution,
      data.message,
      agent?.id ?? null,
      status,
      now,
      now,
    );
    if (agent)
      db.prepare('UPDATE sales_agents SET last_assigned_at=? WHERE id=?').run(Date.now(), agent.id);
    db.exec('COMMIT');
    return requestReceipt(id);
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function requestReceipt(id: string) {
  return getDatabase()
    .prepare(
      `SELECT r.id,r.status,a.name AS agentName,a.booking_url AS bookingUrl FROM sales_requests r LEFT JOIN sales_agents a ON a.id=r.agent_id WHERE r.id=?`,
    )
    .get(id) as unknown as {
    id: string;
    status: string;
    agentName: string | null;
    bookingUrl: string | null;
  };
}
export function requestsForUser(userId: string): SavedRequest[] {
  return getDatabase()
    .prepare(
      `SELECT r.id,r.kind,r.solution,r.message,r.status,r.created_at AS createdAt,a.name AS agentName,a.booking_url AS bookingUrl FROM sales_requests r LEFT JOIN sales_agents a ON a.id=r.agent_id WHERE r.user_id=? ORDER BY r.created_at DESC LIMIT 100`,
    )
    .all(userId) as unknown as SavedRequest[];
}
export function allowRequest(key: string, max = 5, windowMs = 60000) {
  const db = getDatabase();
  const now = Date.now();
  db.prepare('DELETE FROM request_rate_limits WHERE expires_at < ?').run(now);
  const result = db
    .prepare(
      `INSERT INTO request_rate_limits(key,count,expires_at) VALUES(?,1,?)
    ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count,expires_at`,
    )
    .get(key, now + windowMs) as { count: number; expires_at: number };
  return {
    allowed: result.count <= max,
    retryAfter: Math.max(1, Math.ceil((result.expires_at - now) / 1000)),
  };
}
