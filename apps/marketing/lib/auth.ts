import { validEmail } from './email';
import { betterAuth } from 'better-auth';
import { APIError } from 'better-auth/api';
import { getMigrations } from 'better-auth/db/migration';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { authDatabase, privateDirectory } from './storage';
import { readProfile } from './profile';
import {
  pendingRegistration,
  recordAccountLogin,
  markPending,
  resolveAccount,
} from './account-access';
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
        )),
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
    logger: { disabled: true },
    disabledPaths: ['/sign-up/email', '/change-email', '/delete-user'],
    emailAndPassword: {
      enabled: true,
      disableSignUp: !provisioning && !registration,
      autoSignIn: false,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      requireEmailVerification: false,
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
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            const legacy = advisors().find((entry) => entry.email === user.email.toLowerCase());
            if (provisioning && legacy?.enabled)
              return { data: { ...user, email: legacy.email, name: legacy.name } };
            const pending = pendingRegistration(user.email);
            if (!registration || !pending || legacy?.role === 'admin' || legacy?.enabled === false)
              return false;
            return { data: { ...user, email: pending.email, name: pending.name } };
          },
          after: async (user) => {
            if (registration) markPending(user.id);
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            const user = authDatabase()
              .prepare('SELECT id,email,name,emailVerified FROM user WHERE id=?')
              .get(session.userId) as
              | {
                  id: string;
                  email: string;
                  name: string;
                  emailVerified: number;
                }
              | undefined;
            if (
              !user ||
              !resolveAccount({ ...user, emailVerified: Boolean(user.emailVerified) }, advisors())
            )
              throw new APIError('FORBIDDEN', {
                message: 'El acceso requiere aprobación del administrador.',
                code: 'ACCESS_NOT_APPROVED',
              });
          },
          after: async (session) => {
            recordAccountLogin(session.userId);
          },
        },
      },
    },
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
  if (!session) return null;
  const advisor = resolveAccount(session.user, advisors());
  if (!advisor) return null;
  const actor = { ...advisor, userId: session.user.id };
  return { ...actor, name: readProfile(actor).name };
}
