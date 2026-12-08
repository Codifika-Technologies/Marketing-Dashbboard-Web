import { createHash } from 'node:crypto';
import { createMarketingAuth, environment, getAuth } from './auth';
import { authDatabase } from './storage';
import { validEmail } from './email';
import { checkOrigin, failure, HttpError, json, privateHeaders } from './security';

export const registrationMessage =
  'Registro recibido. Podrás iniciar sesión cuando tu correo esté habilitado por el administrador.';

export function validateRegistration(input: Record<string, unknown>) {
  const allowed = ['name', 'email', 'password', 'confirmPassword', 'website'];
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  if (
    Object.keys(input).some((key) => !allowed.includes(key)) ||
    name.length < 2 ||
    name.length > 100 ||
    /[<>\u0000-\u001f\u007f]/.test(name) ||
    !validEmail(email) ||
    typeof input.password !== 'string' ||
    input.password.length < 12 ||
    input.password.length > 128 ||
    input.password !== input.confirmPassword ||
    (input.website !== undefined && typeof input.website !== 'string')
  )
    throw new HttpError(
      400,
      'Revisa tu nombre, correo y contraseñas. Usa entre 12 y 128 caracteres para la contraseña y repítela sin cambios.',
    );
  return { name, email, password: input.password };
}

export function rateRegistrationAttempt(email: string) {
  const db = authDatabase();
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  db.exec(
    'CREATE TABLE IF NOT EXISTS marketing_registration_limits(key TEXT PRIMARY KEY,count INTEGER NOT NULL,expires_at INTEGER NOT NULL)',
  );
  db.prepare('DELETE FROM marketing_registration_limits WHERE expires_at<?').run(now);
  for (const [key, maximum] of [
    ['global', 20],
    [createHash('sha256').update(email.trim().toLowerCase()).digest('hex'), 3],
  ] as const) {
    const row = db
      .prepare(
        'INSERT INTO marketing_registration_limits VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count',
      )
      .get(key, now + windowMs) as { count: number };
    if (row.count > maximum)
      throw new HttpError(
        429,
        'Has realizado varios intentos. Espera unos minutos antes de volver a registrarte.',
      );
  }
}

export async function handleRegistration(request: Request) {
  try {
    checkOrigin(request);
    if (!environment().configured)
      throw new HttpError(503, 'El registro todavía no está disponible. Inténtalo más tarde.');
    const input = await json(request, 4096);
    const account = validateRegistration(input);
    rateRegistrationAttempt(account.email);
    if (!input.website) {
      await getAuth();
      // Server-only API: the generic Better Auth sign-up route remains inaccessible.
      await createMarketingAuth(false, true).api.signUpEmail({ body: account });
    }
    // Equal response for existing, new, and administrator identities; no session or IDs.
    return Response.json(
      { message: registrationMessage },
      { status: 202, headers: privateHeaders },
    );
  } catch (error) {
    const response = failure(error);
    if (response.status === 429) response.headers.set('Retry-After', '900');
    return response;
  }
}
