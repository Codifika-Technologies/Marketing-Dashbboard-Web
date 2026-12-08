import { createHash } from 'node:crypto';
import { environment, getAuth } from './auth';
import { authDatabase } from './storage';
import { validEmail } from './email';
import { mailgunConfiguration } from './mailgun';
import { recordRegistration, rememberRegistration } from './account-access';
import { checkOrigin, failure, HttpError, json, privateHeaders } from './security';

export const registrationMessage =
  'Revisa tu correo. Si podemos procesar la solicitud, recibirás un enlace de un solo uso para confirmar tu correo y entrar como asesor. Caduca en cinco minutos.';

export function validateRegistration(input: Record<string, unknown>) {
  const allowed = ['name', 'email', 'website'];
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  if (
    Object.keys(input).some((key) => !allowed.includes(key)) ||
    name.length < 2 ||
    name.length > 100 ||
    /[<>\u0000-\u001f\u007f]/.test(name) ||
    !validEmail(email) ||
    (input.website !== undefined && typeof input.website !== 'string')
  )
    throw new HttpError(400, 'Revisa tu nombre y correo corporativo.');
  return { name, email };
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
    if (!environment().configured || !mailgunConfiguration().configured)
      throw new HttpError(503, 'El registro todavía no está disponible. Inténtalo más tarde.');
    recordFailure = true;
    const input = await json(request, 4096);
    email = input.email;
    const account = validateRegistration(input);
    rateRegistrationAttempt(account.email);
    if (!input.website) {
      const auth = await getAuth();
      rememberRegistration(account);
      await auth.api.signInMagicLink({
        headers: { origin: environment().origin },
        body: {
          email: account.email,
          callbackURL: '/',
          newUserCallbackURL: '/',
          errorCallbackURL: '/iniciar-sesion',
        },
      });
      recordRegistration('link_requested', account.email);
    } else {
      recordRegistration('bot_blocked');
    }
    // No identity/session before email ownership is proved; never enumerate accounts.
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
