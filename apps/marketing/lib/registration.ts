import { createHash } from 'node:crypto';
import { environment, getAuth, createMarketingAuth, advisors } from './auth';
import { authDatabase } from './storage';
import { validEmail } from './email';
import { recordRegistration, rememberRegistration } from './account-access';
import { checkOrigin, failure, HttpError, json, privateHeaders } from './security';

export const registrationMessage =
  'Solicitud recibida. Tu acceso quedará pendiente hasta que el administrador lo apruebe. Si ya tienes cuenta, utiliza Iniciar sesión.';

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
    input.confirmPassword !== input.password ||
    (input.website !== undefined && typeof input.website !== 'string')
  )
    throw new HttpError(400, 'Revisa tu nombre, correo y contraseñas (entre 12 y 128 caracteres).');
  return { name, email, password: input.password as string };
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
  let email: unknown;
  let recordFailure = false;
  try {
    checkOrigin(request);
    if (!environment().configured)
      throw new HttpError(503, 'El registro todavía no está disponible. Inténtalo más tarde.');
    recordFailure = true;
    const input = await json(request, 4096);
    email = input.email;
    const account = validateRegistration(input);
    rateRegistrationAttempt(account.email);
    if (!input.website) {
      const auth = await getAuth();
      const existing = authDatabase()
        .prepare('SELECT id FROM user WHERE email=?')
        .get(account.email);
      const legacy = advisors().find((entry) => entry.email === account.email);
      // Public registration cannot initialize an administrator or replace any credential.
      if (existing || legacy?.role === 'admin' || legacy?.enabled === false) {
        await (await auth.$context).password.hash(account.password);
      } else {
        rememberRegistration(account);
        await createMarketingAuth(false, true).api.signUpEmail({
          body: { name: account.name, email: account.email, password: account.password },
        });
      }
      recordRegistration('registration_received', account.email);
    } else {
      recordRegistration('bot_blocked');
    }
    // Never establish a session or disclose whether an account already exists.
    return Response.json(
      { message: registrationMessage },
      { status: 202, headers: privateHeaders },
    );
  } catch (error) {
    if (recordFailure)
      recordRegistration(
        error instanceof HttpError && error.status === 429
          ? 'rate_limited'
          : error instanceof HttpError
            ? 'invalid_input'
            : 'delivery_failed',
        email,
      );
    const response = failure(error);
    if (response.status === 429) response.headers.set('Retry-After', '900');
    return response;
  }
}
