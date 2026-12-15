import { authDatabase } from './storage';
import { avatarTones, defaultProfile, type ProfileDetails } from './profile-types';
import type { Actor } from './auth';
import { HttpError } from './security';

function database() {
  const db = authDatabase();
  db.exec(`CREATE TABLE IF NOT EXISTS marketing_user_profiles(
    user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
    name TEXT NOT NULL,title TEXT NOT NULL,phone TEXT NOT NULL,
    signature TEXT NOT NULL,avatar_tone TEXT NOT NULL,updated_at INTEGER NOT NULL
  )`);
  return db;
}
export function readProfile(actor: Pick<Actor, 'userId' | 'name'>): ProfileDetails {
  const row = database()
    .prepare(
      'SELECT name,title,phone,signature,avatar_tone AS avatarTone FROM marketing_user_profiles WHERE user_id=?',
    )
    .get(actor.userId) as ProfileDetails | undefined;
  return row ? { ...row } : defaultProfile(actor.name);
}
export function saveProfile(actor: Actor, input: Record<string, unknown>): ProfileDetails {
  const allowed = ['action', 'name', 'title', 'phone', 'signature', 'avatarTone'];
  if (Object.keys(input).some((key) => !allowed.includes(key)))
    throw new HttpError(400, 'Solo puedes modificar los datos de tu perfil.');
  if (
    ['name', 'title', 'phone', 'signature', 'avatarTone'].some(
      (key) => typeof input[key] !== 'string',
    )
  )
    throw new HttpError(400, 'Completa los datos del perfil.');
  const name = (input.name as string).trim();
  const title = (input.title as string).trim();
  const phone = (input.phone as string).trim();
  const signature = (input.signature as string).replace(/\r\n?/g, '\n').trim();
  if (
    name.length < 2 ||
    name.length > 100 ||
    title.length > 80 ||
    [name, title, phone].some((value) => /[\u0000-\u001f\u007f]/.test(value)) ||
    phone.length > 32 ||
    (phone && (!/^[+\d ().-]+$/.test(phone) || phone.replace(/\D/g, '').length < 7)) ||
    signature.length > 1500 ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(signature) ||
    !avatarTones.includes(input.avatarTone as ProfileDetails['avatarTone'])
  )
    throw new HttpError(400, 'Revisa el nombre, cargo, teléfono y firma del perfil.');
  const profile = {
    name,
    title,
    phone,
    signature,
    avatarTone: input.avatarTone as ProfileDetails['avatarTone'],
  };
  const db = database();
  db.exec('BEGIN IMMEDIATE');
  try {
    const updated = db
      .prepare('UPDATE user SET name=?,updatedAt=? WHERE id=?')
      .run(name, Date.now(), actor.userId);
    if (!updated.changes) throw new HttpError(401, 'Vuelve a iniciar sesión.');
    db.prepare(
      `INSERT INTO marketing_user_profiles VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET name=excluded.name,title=excluded.title,phone=excluded.phone,
      signature=excluded.signature,avatar_tone=excluded.avatar_tone,updated_at=excluded.updated_at`,
    ).run(actor.userId, name, title, phone, signature, profile.avatarTone, Date.now());
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return profile;
}
