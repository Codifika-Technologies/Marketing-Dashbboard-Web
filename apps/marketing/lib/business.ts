import { validEmail } from './email';
import { assertNotPublic } from './storage';
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { getDatabase } from '../../../lib/server/database';
import { listAgents, saveSalesRequest } from '../../../lib/server/sales';
import { campaignAttachments } from './attachments';
import type { Actor } from './auth';
import { memberAgentId } from './account-access';
export function businessDatabase() {
  if (!process.env.CODIFIKA_DATA_DIR) {
    if (process.env.NODE_ENV === 'production' && process.env.MARKETING_LOCAL_MODE !== 'true')
      throw new Error('Business data directory required');
    process.env.CODIFIKA_DATA_DIR = path.resolve(process.cwd(), '../../.data');
  }
  const candidate = path.resolve(process.env.CODIFIKA_DATA_DIR);
  assertNotPublic(candidate);
  if (existsSync(candidate)) assertNotPublic(realpathSync(candidate));
  const db = getDatabase();
  db.exec(`
 CREATE TABLE IF NOT EXISTS crm_details(request_id TEXT PRIMARY KEY REFERENCES sales_requests(id),amount_cents INTEGER NOT NULL DEFAULT 0,note TEXT NOT NULL DEFAULT '',updated_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS marketing_files(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,name TEXT NOT NULL,size INTEGER NOT NULL,extension TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS marketing_contacts(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,email TEXT NOT NULL,consent_source TEXT NOT NULL DEFAULT '',consent_at TEXT,created_at TEXT NOT NULL,UNIQUE(owner_id,email));
 CREATE TABLE IF NOT EXISTS marketing_contact_profiles(contact_id TEXT PRIMARY KEY REFERENCES marketing_contacts(id),name TEXT NOT NULL,company TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS marketing_suppressions(email TEXT PRIMARY KEY,reason TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS marketing_campaigns(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,name TEXT NOT NULL,subject TEXT NOT NULL,body TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'draft',created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS marketing_campaign_archives(campaign_id TEXT PRIMARY KEY REFERENCES marketing_campaigns(id),archived_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS marketing_attachments(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,name TEXT NOT NULL,size INTEGER NOT NULL,mime TEXT NOT NULL,sha256 TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS marketing_campaign_attachments(campaign_id TEXT NOT NULL REFERENCES marketing_campaigns(id),attachment_id TEXT NOT NULL REFERENCES marketing_attachments(id),position INTEGER NOT NULL,PRIMARY KEY(campaign_id,attachment_id));
 CREATE TABLE IF NOT EXISTS marketing_campaign_content(campaign_id TEXT PRIMARY KEY REFERENCES marketing_campaigns(id),html TEXT NOT NULL,inline_images TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS marketing_campaign_audience(campaign_id TEXT PRIMARY KEY REFERENCES marketing_campaigns(id),contact_ids TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS marketing_recipients(id TEXT PRIMARY KEY,campaign_id TEXT NOT NULL REFERENCES marketing_campaigns(id),contact_id TEXT NOT NULL REFERENCES marketing_contacts(id),email TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',token_hash TEXT UNIQUE NOT NULL,token TEXT NOT NULL,provider_id TEXT,last_error TEXT,UNIQUE(campaign_id,email));
 CREATE TABLE IF NOT EXISTS marketing_recipient_profiles(recipient_id TEXT PRIMARY KEY REFERENCES marketing_recipients(id),name TEXT NOT NULL,company TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS marketing_audit(id TEXT PRIMARY KEY,actor_id TEXT NOT NULL,action TEXT NOT NULL,record_id TEXT,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS marketing_send_attempts(recipient_id TEXT PRIMARY KEY REFERENCES marketing_recipients(id),owner_id TEXT NOT NULL,attempted_at INTEGER NOT NULL,state TEXT NOT NULL,provider_id TEXT);
 CREATE INDEX IF NOT EXISTS marketing_attempt_time ON marketing_send_attempts(attempted_at);
 CREATE INDEX IF NOT EXISTS marketing_attempt_owner ON marketing_send_attempts(owner_id,attempted_at);
 CREATE TABLE IF NOT EXISTS marketing_delivery_hold(id INTEGER PRIMARY KEY CHECK(id=1),reason TEXT NOT NULL,created_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS marketing_recipient_delivery(recipient_id TEXT PRIMARY KEY REFERENCES marketing_recipients(id),state TEXT NOT NULL,updated_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS marketing_ses_events(id TEXT PRIMARY KEY,payload_hash TEXT NOT NULL,created_at INTEGER NOT NULL);
 `);
  return db;
}
export function audit(actor: Actor, action: string, id: string) {
  businessDatabase()
    .prepare('INSERT INTO marketing_audit VALUES(?,?,?,?,?)')
    .run(randomUUID(), actor.userId, action, id, new Date().toISOString());
}
export function scope(actor: Actor, alias = 'r') {
  return { sql: `${alias}.agent_id=?`, args: [actor.agentId] };
}
export type Lead = {
  id: string;
  name: string;
  email: string;
  company: string;
  solution: string;
  message: string;
  status: string;
  agentName: string | null;
  agentId: string | null;
  createdAt: string;
  amountCents: number;
  note: string;
};
export function leads(actor: Actor): Lead[] {
  const db = businessDatabase();
  listAgents();
  const filter = scope(actor);
  return db
    .prepare(
      `SELECT r.id,r.name,r.email,r.company,r.solution,r.message,r.status,r.agent_id AS agentId,r.created_at AS createdAt,a.name AS agentName,COALESCE(d.amount_cents,0) AS amountCents,COALESCE(d.note,'') AS note FROM sales_requests r LEFT JOIN sales_agents a ON a.id=r.agent_id LEFT JOIN crm_details d ON d.request_id=r.id WHERE ${filter.sql} ORDER BY r.created_at DESC LIMIT 1000`,
    )
    .all(...filter.args) as unknown as Lead[];
}
export function owned(
  actor: Actor,
  table: 'marketing_files' | 'marketing_contacts' | 'marketing_campaigns',
  id: string,
) {
  return businessDatabase()
    .prepare(`SELECT * FROM ${table} WHERE id=? AND owner_id=?`)
    .get(id, actor.userId);
}
export function createLead(actor: Actor, input: Record<string, unknown>) {
  businessDatabase();
  const name = String(input.name || '').trim(),
    email = String(input.email || '').trim(),
    message = String(input.message || '').trim();
  if (
    name.length < 2 ||
    name.length > 100 ||
    email.length > 254 ||
    !validEmail(email) ||
    message.length < 15 ||
    message.length > 3000 ||
    input.consent !== 'yes'
  )
    throw new Error('Revisa nombre, correo, contexto y autorización.');
  const agents = listAgents();
  const agentId = actor.agentId;
  if (input.agentId !== undefined && input.agentId !== actor.agentId)
    throw new Error('Los contactos se asignan exclusivamente a tu perfil.');
  if (agentId === memberAgentId(actor.userId)) {
    const db = businessDatabase();
    const id = randomUUID();
    const now = new Date().toISOString();
    // Self-registered advisors own private CRM records; they do not join the public routing roster.
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        'INSERT INTO sales_agents(id,name,enabled) VALUES(?,?,0) ON CONFLICT(id) DO UPDATE SET name=excluded.name',
      ).run(agentId, actor.name);
      db.prepare(
        `INSERT INTO sales_requests(id,submission_id,fingerprint,user_id,kind,name,email,company,solution,message,agent_id,status,created_at,consent_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        id,
        randomUUID(),
        createHash('sha256').update(id).digest('hex'),
        null,
        'information',
        name,
        email,
        String(input.company || '').slice(0, 120),
        '',
        message,
        agentId,
        'new',
        now,
        now,
      );
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    audit(actor, 'lead.created', id);
    return { id, status: 'new', agentName: actor.name, bookingUrl: null };
  }
  if (!agents.some((a) => a.id === agentId)) throw new Error('Selecciona un agente habilitado.');
  const receipt = saveSalesRequest(
    {
      submissionId: randomUUID(),
      kind: 'information',
      name,
      email,
      company: String(input.company || '').slice(0, 120),
      solution: '',
      message,
      agentId,
      consent: 'yes',
      website: '',
    },
    null,
  );
  audit(actor, 'lead.created', receipt.id);
  return receipt;
}
export function updateLead(actor: Actor, input: Record<string, unknown>) {
  const id = String(input.id || '');
  const filter = scope(actor);
  const db = businessDatabase();
  const row = db
    .prepare(`SELECT id FROM sales_requests r WHERE id=? AND ${filter.sql}`)
    .get(id, ...filter.args);
  if (!row) return false;
  const status = String(input.status || '');
  if (
    ![
      'new',
      'qualified',
      'proposal',
      'won',
      'lost',
      'closed',
      'pending_booking',
      'scheduled',
    ].includes(status)
  )
    throw new Error('Selecciona un estado válido.');
  const value = String(input.amount || '0');
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(value)) throw new Error('Revisa el importe en MXN.');
  const [whole, fraction = ''] = value.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  const note = String(input.note || '');
  if (note.length > 3000) throw new Error('La nota es demasiado extensa.');
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE sales_requests SET status=? WHERE id=?').run(status, id);
    db.prepare(
      `INSERT INTO crm_details VALUES(?,?,?,?) ON CONFLICT(request_id) DO UPDATE SET amount_cents=excluded.amount_cents,note=excluded.note,updated_at=excluded.updated_at`,
    ).run(id, cents, note, new Date().toISOString());
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  audit(actor, 'lead.updated', id);
  return true;
}
export function dashboard(actor: Actor) {
  const db = businessDatabase();
  const list = leads(actor);
  const filter = scope(actor);
  const stats = db
    .prepare(
      `SELECT COUNT(*) AS leads,COALESCE(SUM(CASE WHEN r.status='won' THEN 1 ELSE 0 END),0) AS won,COALESCE(SUM(CASE WHEN r.status='won' THEN d.amount_cents ELSE 0 END),0) AS revenueCents,COALESCE(SUM(CASE WHEN r.status NOT IN ('closed','lost','won','archived') THEN 1 ELSE 0 END),0) AS active FROM sales_requests r LEFT JOIN crm_details d ON d.request_id=r.id WHERE ${filter.sql}`,
    )
    .get(...filter.args) as { leads: number; won: number; revenueCents: number; active: number };
  const own = { sql: 'owner_id=?', args: [actor.userId] };
  const files = db
    .prepare(
      `SELECT id,name,size,extension,created_at AS createdAt,owner_id AS ownerId FROM marketing_files WHERE ${own.sql} ORDER BY created_at DESC LIMIT 100`,
    )
    .all(...own.args) as unknown as {
    id: string;
    name: string;
    size: number;
    extension: string;
    createdAt: string;
    ownerId: string;
  }[];
  const contacts = db
    .prepare(
      `SELECT c.id,c.email,COALESCE(p.name,'') AS name,COALESCE(p.company,'') AS company,c.consent_at AS consentAt,c.consent_source AS consentSource,c.owner_id AS ownerId FROM marketing_contacts c LEFT JOIN marketing_contact_profiles p ON p.contact_id=c.id WHERE c.owner_id=? ORDER BY c.created_at DESC LIMIT 2000`,
    )
    .all(...own.args) as unknown as {
    id: string;
    email: string;
    name: string;
    company: string;
    consentAt: string | null;
    consentSource: string;
    ownerId: string;
  }[];
  const campaigns = db
    .prepare(
      `SELECT c.id,c.name,c.subject,c.body,c.status,c.created_at AS createdAt,c.owner_id AS ownerId,a.archived_at AS archivedAt,COUNT(r.id) AS total,
       COALESCE(SUM(r.status='accepted'),0) AS accepted,COALESCE(SUM(r.status='pending'),0) AS pending,
       COALESCE(SUM(r.status='processing'),0) AS processing,COALESCE(SUM(r.status='failed'),0) AS failed,
       COALESCE(SUM(r.status='unknown'),0) AS uncertain,COALESCE(SUM(r.status='suppressed'),0) AS suppressed,
       COALESCE(SUM(d.state='delivered'),0) AS delivered,COALESCE(SUM(d.state='bounced'),0) AS bounced,COALESCE(SUM(d.state='complained'),0) AS complained
       FROM marketing_campaigns c LEFT JOIN marketing_recipients r ON r.campaign_id=c.id
       LEFT JOIN marketing_campaign_archives a ON a.campaign_id=c.id
       LEFT JOIN marketing_recipient_delivery d ON d.recipient_id=r.id
       WHERE c.owner_id=? GROUP BY c.id ORDER BY c.created_at DESC LIMIT 100`,
    )
    .all(...own.args) as unknown as {
    id: string;
    name: string;
    subject: string;
    body: string;
    status: string;
    createdAt: string;
    ownerId: string;
    archivedAt?: string | null;
    total: number;
    accepted: number;
    pending: number;
    processing: number;
    failed: number;
    uncertain: number;
    suppressed: number;
    delivered: number;
    bounced: number;
    complained: number;
  }[];
  return {
    leads: list.map((row) => ({ ...row })),
    files: files.map((row) => ({ ...row })),
    contacts: contacts.map((row) => ({ ...row })),
    campaigns: campaigns.map((row) => ({
      ...row,
      ownerName: actor.name,
      attachments: campaignAttachments(row.id, actor.userId),
    })),
    agents: [{ id: actor.agentId, name: actor.name }],
    stats: { ...stats },
    snapshot: new Date().toISOString(),
  };
}
export function fingerprint(value: string) {
  return createHash('sha256').update(value).digest('hex');
}
export type DashboardData = ReturnType<typeof dashboard>;
