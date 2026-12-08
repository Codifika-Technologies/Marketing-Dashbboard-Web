import { getActor, environment } from './auth';
import { businessDatabase } from './business';
import type { Actor } from './auth';
import { authDatabase } from './storage';
import { createHash } from 'node:crypto';
export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export const privateHeaders = { 'Cache-Control': 'private, no-store' };
// Independent of proxy IP headers: avoid unlimited login emails behind an untrusted proxy.
export function rateLoginAttempt(email: string) {
  const db = authDatabase();
  const now = Date.now();
  db.exec(
    'CREATE TABLE IF NOT EXISTS marketing_login_limits(key TEXT PRIMARY KEY,count INTEGER NOT NULL,expires_at INTEGER NOT NULL)',
  );
  db.prepare('DELETE FROM marketing_login_limits WHERE expires_at<?').run(now);
  for (const [key, max] of [
    ['global', 100],
    [createHash('sha256').update(email.trim().toLowerCase()).digest('hex'), 5],
  ] as const) {
    const row = db
      .prepare(
        'INSERT INTO marketing_login_limits VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count',
      )
      .get(key, now + 60000) as { count: number };
    if (row.count > max)
      throw new HttpError(429, 'Espera un momento antes de volver a solicitar acceso.');
  }
}
export async function actorFor(request: Request) {
  const actor = await getActor(request.headers);
  if (!actor) throw new HttpError(401, 'Inicia sesión con una cuenta de asesor autorizada.');
  return actor;
}
export function checkOrigin(request: Request) {
  if (request.headers.get('origin') !== environment().origin)
    throw new HttpError(403, 'Origen no permitido.');
}
export function rateLimit(actor: Actor) {
  const db = businessDatabase();
  const now = Date.now();
  db.prepare('DELETE FROM request_rate_limits WHERE expires_at<?').run(now);
  const row = db
    .prepare(
      `INSERT INTO request_rate_limits VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count`,
    )
    .get(`marketing:${actor.userId}`, now + 60000) as { count: number };
  if (row.count > 60) throw new HttpError(429, 'Espera un momento antes de volver a intentarlo.');
}
export async function bytes(request: Request, max = 200000) {
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const value = await reader.read();
      if (value.done) break;
      size += value.value.byteLength;
      if (size > max) {
        await reader.cancel();
        throw new HttpError(413, 'El archivo o la solicitud supera el tamaño permitido.');
      }
      chunks.push(value.value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}
export async function json(request: Request, maximum = 200000) {
  if (!request.headers.get('content-type')?.startsWith('application/json'))
    throw new HttpError(415, 'Usa un formato JSON válido.');
  try {
    const value: unknown = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(await bytes(request, maximum)),
    );
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value as Record<string, unknown>;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'Revisa los datos enviados.');
  }
}
export function failure(error: unknown) {
  const status = error instanceof HttpError ? error.status : 503;
  return Response.json(
    {
      message:
        error instanceof HttpError
          ? error.message
          : 'No pudimos completar la operación. Inténtalo de nuevo.',
    },
    { status, headers: { ...privateHeaders, ...(status === 429 ? { 'Retry-After': '60' } : {}) } },
  );
}
