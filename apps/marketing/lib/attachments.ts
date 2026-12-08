import { randomUUID, createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { businessDatabase, audit } from './business';
import { privateDirectory } from './storage';
import { HttpError } from './security';
import type { Actor } from './auth';
import {
  validateAttachment,
  validateAttachmentSet,
  type AttachmentSummary,
} from './attachment-policy';

type AttachmentRow = AttachmentSummary & { owner_id: string; sha256: string };
async function attachmentPath(id: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(id)) throw new HttpError(404, 'Adjunto no encontrado.');
  const directory = path.join(privateDirectory(), 'attachments');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  return path.join(directory, id);
}
function summary(row: AttachmentSummary): AttachmentSummary {
  return { id: row.id, name: row.name, size: row.size, mime: row.mime };
}
export async function saveAttachment(actor: Actor, name: string, buffer: Buffer, mime = '') {
  let file;
  try {
    file = validateAttachment(name, buffer, mime);
  } catch (error) {
    throw new HttpError(400, (error as Error).message);
  }
  const db = businessDatabase();
  const id = randomUUID();
  const target = await attachmentPath(id);
  await writeFile(target, buffer, { flag: 'wx', mode: 0o600 });
  try {
    db.exec('BEGIN IMMEDIATE');
    const usage = db
      .prepare(
        'SELECT COUNT(*) AS count,COALESCE(SUM(size),0) AS bytes FROM marketing_attachments WHERE owner_id=?',
      )
      .get(actor.userId) as { count: number; bytes: number };
    if (usage.count >= 100 || usage.bytes + buffer.length > 200 * 1024 * 1024)
      throw new HttpError(413, 'El almacenamiento de adjuntos de este perfil está completo.');
    db.prepare('INSERT INTO marketing_attachments VALUES(?,?,?,?,?,?,?)').run(
      id,
      actor.userId,
      file.name,
      file.size,
      file.mime,
      createHash('sha256').update(buffer).digest('hex'),
      new Date().toISOString(),
    );
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    await unlink(target);
    throw error;
  }
  audit(actor, 'attachment.uploaded', id);
  return { id, name: file.name, size: file.size, mime: file.mime };
}
export async function readAttachment(actor: Pick<Actor, 'userId'>, id: string) {
  const row = businessDatabase()
    .prepare('SELECT * FROM marketing_attachments WHERE id=? AND owner_id=?')
    .get(id, actor.userId) as AttachmentRow | undefined;
  if (!row) throw new HttpError(404, 'Adjunto no encontrado.');
  const buffer = await readFile(await attachmentPath(id));
  if (
    buffer.length !== row.size ||
    createHash('sha256').update(buffer).digest('hex') !== row.sha256
  )
    throw new HttpError(409, 'El adjunto cambió. Vuelve a cargarlo antes de enviar.');
  return { ...summary(row), buffer };
}
export async function deleteUnlinkedAttachment(actor: Actor, id: string) {
  const db = businessDatabase();
  const row = db
    .prepare('SELECT id FROM marketing_attachments WHERE id=? AND owner_id=?')
    .get(id, actor.userId);
  if (!row) throw new HttpError(404, 'Adjunto no encontrado.');
  const result = db
    .prepare(
      'DELETE FROM marketing_attachments WHERE id=? AND owner_id=? AND NOT EXISTS(SELECT 1 FROM marketing_campaign_attachments WHERE attachment_id=?)',
    )
    .run(id, actor.userId, id);
  if (!result.changes) throw new HttpError(409, 'El adjunto ya forma parte de una campaña.');
  await unlink(await attachmentPath(id));
}
export function selectAttachments(actor: Actor, input: unknown): AttachmentRow[] {
  if (input === undefined) return [];
  if (
    !Array.isArray(input) ||
    input.length > 5 ||
    input.some((id) => typeof id !== 'string') ||
    new Set(input).size !== input.length
  )
    throw new HttpError(400, 'Revisa la lista de adjuntos.');
  const files = input.map(
    (id) =>
      businessDatabase()
        .prepare('SELECT * FROM marketing_attachments WHERE id=? AND owner_id=?')
        .get(id, actor.userId) as AttachmentRow | undefined,
  );
  if (files.some((file) => !file)) throw new HttpError(404, 'Adjunto no encontrado en tu perfil.');
  try {
    validateAttachmentSet(files as AttachmentRow[]);
  } catch (error) {
    throw new HttpError(400, (error as Error).message);
  }
  return files as AttachmentRow[];
}
export function campaignAttachments(campaignId: string, ownerId: string): AttachmentSummary[] {
  return (
    businessDatabase()
      .prepare(
        'SELECT a.id,a.name,a.size,a.mime FROM marketing_campaign_attachments ca JOIN marketing_attachments a ON a.id=ca.attachment_id JOIN marketing_campaigns c ON c.id=ca.campaign_id WHERE c.id=? AND c.owner_id=? AND a.owner_id=c.owner_id ORDER BY ca.position',
      )
      .all(campaignId, ownerId) as unknown as AttachmentSummary[]
  ).map(summary);
}
export async function deliveryAttachments(campaignId: string, ownerId: string) {
  const files = campaignAttachments(campaignId, ownerId);
  validateAttachmentSet(files);
  return Promise.all(files.map((file) => readAttachment({ userId: ownerId }, file.id)));
}
