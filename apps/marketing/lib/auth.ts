import { validEmail } from './email';
import { betterAuth } from 'better-auth';
import { magicLink } from 'better-auth/plugins/magic-link';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { getMigrations } from 'better-auth/db/migration';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { authDatabase, privateDirectory } from './storage';
import { mailgunConfiguration, sendMailgunEmail } from './mailgun';
export type Advisor = {
  email: string;
  name: string;
  agentId: string;
  role: 'admin' | 'advisor';
  enabled: boolean;
};
export type Actor = Advisor & { userId: string };
export function environment() {
  const url = new URL(process.env.MARKETING_ORIGIN || 'http://127.0.0.1:3004');
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  const local =
    loopback &&
    (process.env.NODE_ENV !== 'production' || process.env.MARKETING_LOCAL_MODE === 'true');
  return {
    origin: url.origin,
    local,
    configured:
      local ||
      (url.protocol === 'https:' &&
        !loopback &&
        Boolean(
          process.env.MARKETING_AUTH_SECRET && process.env.MARKETING_AUTH_SECRET.length >= 32,
        ) &&
        mailgunConfiguration().configured),
  };
}
export function advisors(): Advisor[] {
  const file = path.join(privateDirectory(), 'advisors.json');
  if (!existsSync(file)) return [];
  const data: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(data) || data.length > 100) throw new Error('Invalid advisor roster');
  if (
    new Set(data.map((r) => String(r?.email).trim().toLowerCase())).size !== data.length ||
    new Set(data.map((r) => r?.agentId)).size !== data.length
  )
    throw new Error('Duplicate advisor');
  return data.map((item: unknown) => {
    if (!item || typeof item !== 'object') throw new Error('Invalid advisor');
    const r = item as Record<string, unknown>;
    if (
      typeof r.email !== 'string' ||
      !validEmail(r.email) ||
      typeof r.name !== 'string' ||
      r.name.length > 100 ||
      typeof r.agentId !== 'string' ||
      !/^[a-z0-9-]{1,64}$/.test(r.agentId) ||
      !['admin', 'advisor'].includes(String(r.role)) ||
      typeof r.enabled !== 'boolean'
    )
      throw new Error('Invalid advisor');
    return {
      email: r.email.trim().toLowerCase(),
      name: r.name,
      agentId: r.agentId,
      role: r.role as Advisor['role'],
      enabled: r.enabled,
    };
  });
}
export function findAdvisor(email: string) {
  return advisors().find((a) => a.enabled && a.email === email.trim().toLowerCase());
}
function secret() {
  if (process.env.MARKETING_AUTH_SECRET) return process.env.MARKETING_AUTH_SECRET;
  const file = path.join(privateDirectory(), 'auth-secret');
  if (existsSync(file)) return readFileSync(file, 'utf8');
  const value = randomBytes(48).toString('base64url');
  writeFileSync(file, value, { flag: 'wx', mode: 0o600 });
  return value;
}
export function createMarketingAuth(provisioning = false, registration = false) {
  const env = environment();
  if (!env.configured) throw new Error('Marketing auth unavailable');
  return betterAuth({
    appName: 'Codifika Marketing',
    baseURL: env.origin,
    secret: secret(),
    database: authDatabase(),
    trustedOrigins: [env.origin],
    telemetry: { enabled: false },
    disabledPaths: ['/sign-up/email', '/change-email', '/delete-user'],
    emailAndPassword: {
      enabled: true,
      disableSignUp: !provisioning && !registration,
      autoSignIn: false,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      requireEmailVerification: !env.local,
    },
    advanced: {
      cookiePrefix: 'codifika-marketing',
      crossSubDomainCookies: { enabled: false },
      useSecureCookies: !env.local,
      ipAddress: { ipAddressHeaders: [] },
    },
    session: { expiresIn: 60 * 60 * 8, updateAge: 60 * 30 },
    rateLimit: {
      enabled: true,
      storage: 'database',
      window: 60,
      max: 80,
      // The HTTP boundary enforces 5 attempts per mailbox and 100 globally.
      // Keep the library's shared-IP fallback from limiting the whole team to five logins.
      customRules: {
        '/sign-in/email': { window: 60, max: 100 },
        '/sign-in/magic-link': { window: 60, max: 100 },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== '/sign-in/magic-link') return;
        const email =
          typeof ctx.body?.email === 'string' ? ctx.body.email.trim().toLowerCase() : '';
        const advisor = findAdvisor(email);
        if (!advisor) return ctx.json({ status: true });
        return {
          context: {
            body: {
              ...ctx.body,
              email,
              name: advisor.name,
              callbackURL: '/',
              newUserCallbackURL: '/',
              errorCallbackURL: '/iniciar-sesion',
            },
          },
        };
      }),
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            const advisor = findAdvisor(user.email);
            // Registration creates an identity, never an advisor authorization or a session.
            // Administrator accounts continue to use the operator-controlled activation flow.
            if (registration && advisor?.role === 'admin')
              throw new APIError('FORBIDDEN', { message: 'Registration unavailable' });
            if (registration && !advisor)
              return { data: { ...user, email: user.email.trim().toLowerCase() } };
            if (!advisor) return false;
            return { data: { ...user, email: advisor.email, name: advisor.name } };
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            const user = authDatabase()
              .prepare('SELECT email FROM user WHERE id=?')
              .get(session.userId) as { email: string } | undefined;
            if (!user || !findAdvisor(user.email)) return false;
          },
        },
      },
    },
    plugins: [
      magicLink({
        expiresIn: 300,
        disableSignUp: false,
        storeToken: 'hashed',
        rateLimit: { window: 60, max: 100 },
        sendMagicLink: async ({ email, url }) => {
          const advisor = findAdvisor(email);
          if (!advisor) throw new Error('Access unavailable');
          await sendMailgunEmail({
            to: advisor.email,
            subject: 'Tu acceso seguro a Codifika Marketing',
            text: `Accede a tu espacio comercial con este enlace de un solo uso, válido durante cinco minutos:\n\n${url}\n\nSi no solicitaste este acceso, ignora este mensaje.`,
          });
        },
      }),
    ],
  });
}
type Auth = ReturnType<typeof createMarketingAuth>;
const state = globalThis as typeof globalThis & { marketingAuth?: Promise<Auth> };
export async function getAuth() {
  if (!state.marketingAuth)
    state.marketingAuth = (async () => {
      const auth = createMarketingAuth();
      const migration = await getMigrations(auth.options);
      await migration.runMigrations();
      return auth;
    })().catch((error) => {
      state.marketingAuth = undefined;
      throw error;
    });
  return state.marketingAuth;
}
export async function getActor(headers: Headers): Promise<Actor | null> {
  if (!environment().configured) return null;
  const session = await (
    await getAuth()
  ).api.getSession({ headers, query: { disableCookieCache: true } });
  if (!session || (!environment().local && !session.user.emailVerified)) return null;
  const advisor = findAdvisor(session.user.email);
  return advisor ? { ...advisor, userId: session.user.id } : null;
}
