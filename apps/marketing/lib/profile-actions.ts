import { getAuth } from './auth';
import { authDatabase } from './storage';
import { readProfile, saveProfile } from './profile';
import {
  actorFor,
  checkOrigin,
  failure,
  HttpError,
  json,
  privateHeaders,
  rateLimit,
} from './security';

function securityAttempt(userId: string) {
  const db = authDatabase(),
    now = Date.now();
  db.exec(
    'CREATE TABLE IF NOT EXISTS marketing_profile_security_limits(user_id TEXT PRIMARY KEY,count INTEGER NOT NULL,expires_at INTEGER NOT NULL)',
  );
  db.prepare('DELETE FROM marketing_profile_security_limits WHERE expires_at<?').run(now);
  const row = db
    .prepare(
      `INSERT INTO marketing_profile_security_limits VALUES(?,1,?)
    ON CONFLICT(user_id) DO UPDATE SET count=count+1 RETURNING count`,
    )
    .get(userId, now + 60000) as { count: number };
  if (row.count > 5) throw new HttpError(429, 'Espera un minuto antes de volver a intentarlo.');
}
export async function handleProfileGet(request: Request) {
  try {
    const actor = await actorFor(request);
    const sessions = await (await getAuth()).api.listSessions({ headers: request.headers });
    return Response.json(
      { profile: readProfile(actor), activeSessions: sessions.length },
      { headers: privateHeaders },
    );
  } catch (error) {
    return failure(error);
  }
}
export async function handleProfilePost(request: Request) {
  try {
    checkOrigin(request);
    const actor = await actorFor(request);
    rateLimit(actor);
    const input = await json(request, 12000);
    if (input.action === 'save')
      return Response.json({ profile: saveProfile(actor, input) }, { headers: privateHeaders });
    const auth = await getAuth();
    let response: Response;
    if (input.action === 'password') {
      if (
        Object.keys(input).some(
          (key) => !['action', 'currentPassword', 'newPassword', 'confirmPassword'].includes(key),
        ) ||
        typeof input.currentPassword !== 'string' ||
        !input.currentPassword ||
        input.currentPassword.length > 128 ||
        typeof input.newPassword !== 'string' ||
        input.newPassword.length < 12 ||
        input.newPassword.length > 128 ||
        input.newPassword !== input.confirmPassword ||
        input.newPassword === input.currentPassword
      )
        throw new HttpError(
          400,
          'Usa una contraseña nueva de 12 a 128 caracteres y confirma que coincida.',
        );
      securityAttempt(actor.userId);
      response = await auth.api.changePassword({
        headers: request.headers,
        body: {
          currentPassword: input.currentPassword,
          newPassword: input.newPassword,
          revokeOtherSessions: true,
        },
        asResponse: true,
      });
    } else if (input.action === 'sessions.revokeOthers') {
      if (Object.keys(input).some((key) => key !== 'action'))
        throw new HttpError(400, 'Solicitud no válida.');
      securityAttempt(actor.userId);
      response = await auth.api.revokeOtherSessions({ headers: request.headers, asResponse: true });
    } else throw new HttpError(400, 'Acción no disponible.');
    if (!response.ok)
      throw new HttpError(
        response.status === 429 ? 429 : 400,
        'No pudimos actualizar la seguridad. Verifica tu contraseña actual o vuelve a iniciar sesión.',
      );
    const headers = new Headers(privateHeaders);
    for (const cookie of response.headers.getSetCookie()) headers.append('Set-Cookie', cookie);
    // Better Auth can return a replacement session token. Only forward its HttpOnly cookie.
    return Response.json({ updated: true }, { headers });
  } catch (error) {
    return failure(error);
  }
}
