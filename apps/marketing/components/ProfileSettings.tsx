'use client';
import { useEffect, useState } from 'react';
import {
  Check,
  KeyRound,
  LockKeyhole,
  MonitorCheck,
  Save,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import { avatarTones, type ProfileDetails } from '@/lib/profile-types';
import styles from './ProfileSettings.module.css';

const toneNames = { blue: 'Azul', violet: 'Violeta', teal: 'Verde', rose: 'Rosa' };
export default function ProfileSettings({
  initial,
  email,
  role,
  demo = false,
  onSaved,
}: {
  initial: ProfileDetails;
  email: string;
  role: 'admin' | 'advisor';
  demo?: boolean;
  onSaved: (profile: ProfileDetails) => void;
}) {
  const [profile, setProfile] = useState(initial),
    [saved, setSaved] = useState(initial);
  const [busy, setBusy] = useState(''),
    [notice, setNotice] = useState(''),
    [error, setError] = useState('');
  const [sessions, setSessions] = useState<number | null>(null);
  const [loading, setLoading] = useState(!demo);
  const [passwords, setPasswords] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  useEffect(() => {
    if (demo) return;
    const abort = new AbortController();
    fetch('/api/perfil', { cache: 'no-store', signal: abort.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!abort.signal.aborted) {
          setProfile(data.profile);
          setSaved(data.profile);
          setSessions(data.activeSessions);
        }
      })
      .catch(() => {
        if (!abort.signal.aborted)
          setError('No pudimos cargar tu perfil. Vuelve a abrir Configuración.');
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [demo]);
  async function submit(action: string) {
    if (busy || demo || loading) return;
    setBusy(action);
    setNotice('');
    setError('');
    try {
      const response = await fetch('/api/perfil', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          action === 'save'
            ? { action, ...profile }
            : action === 'password'
              ? { action, ...passwords }
              : { action },
        ),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || 'No pudimos guardar los cambios.');
      if (action === 'save') {
        setProfile(result.profile);
        setSaved(result.profile);
        onSaved(result.profile);
        setNotice('Perfil guardado. La firma se utilizará en las nuevas campañas.');
      } else {
        setSessions(1);
        setPasswords({ currentPassword: '', newPassword: '', confirmPassword: '' });
        setNotice(
          action === 'password'
            ? 'Contraseña actualizada. Las otras sesiones se han cerrado.'
            : 'Otras sesiones cerradas. Puedes seguir trabajando aquí.',
        );
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Inténtalo de nuevo.');
    } finally {
      setBusy('');
    }
  }
  const dirty = JSON.stringify(profile) !== JSON.stringify(saved);
  const initials =
    profile.name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase() || '?';
  return (
    <div className={styles.root}>
      <section className={`panel ${styles.identity}`} aria-label="Resumen de tu perfil">
        <span
          className={styles.largeAvatar}
          data-avatar-tone={profile.avatarTone}
          aria-hidden="true"
        >
          {initials}
        </span>
        <div className={styles.identityText}>
          <span className="eyebrow">TU PERFIL</span>
          <h2>{profile.name || 'Tu nombre'}</h2>
          <p>{profile.title || 'Personaliza cómo te presentas'}</p>
          <span className={styles.email}>{email || 'Vista de demostración'}</span>
        </div>
        <span className={styles.role}>
          <ShieldCheck size={16} aria-hidden="true" />
          {role === 'admin' ? 'Administrador' : 'Asesor comercial'}
        </span>
      </section>
      <div className={styles.feedback} aria-live="polite" aria-atomic="true">
        {notice && (
          <p className={styles.success}>
            <Check size={17} aria-hidden="true" />
            {notice}
          </p>
        )}
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        {demo && <p>Vista de demostración. Los cambios no se guardan.</p>}
      </div>
      <div className={styles.columns}>
        <form
          className={`panel ${styles.card}`}
          onSubmit={(event) => {
            event.preventDefault();
            void submit('save');
          }}
        >
          <div className={styles.sectionHeading}>
            <UserRound size={21} aria-hidden="true" />
            <div>
              <h2>Información personal</h2>
              <p>Tu identidad dentro del espacio comercial.</p>
            </div>
          </div>
          <fieldset disabled={!!busy || demo || loading} className={styles.fields}>
            <div className={styles.fieldRow}>
              <label>
                Nombre visible
                <input
                  name="name"
                  autoComplete="name"
                  required
                  minLength={2}
                  maxLength={100}
                  value={profile.name}
                  onChange={(event) => setProfile({ ...profile, name: event.target.value })}
                />
              </label>
              <label>
                Cargo <span className={styles.optional}>(opcional)</span>
                <input
                  name="title"
                  autoComplete="organization-title"
                  maxLength={80}
                  placeholder="Tu cargo profesional"
                  value={profile.title}
                  onChange={(event) => setProfile({ ...profile, title: event.target.value })}
                />
              </label>
            </div>
            <div>
              <label>
                Teléfono de contacto <span className={styles.optional}>(opcional)</span>
                <input
                  name="phone"
                  type="tel"
                  autoComplete="tel"
                  maxLength={32}
                  placeholder="+52"
                  aria-describedby="profile-phone-hint"
                  value={profile.phone}
                  onChange={(event) => setProfile({ ...profile, phone: event.target.value })}
                />
              </label>
              <small id="profile-phone-hint">
                Se conserva en tu perfil; puedes incluirlo en tu firma si lo deseas.
              </small>
            </div>
            <fieldset className={styles.tones}>
              <legend>Color del avatar</legend>
              <div className={styles.swatches}>
                {avatarTones.map((tone) => (
                  <label key={tone} className={styles.swatch} data-avatar-tone={tone}>
                    <input
                      type="radio"
                      name="avatarTone"
                      value={tone}
                      checked={profile.avatarTone === tone}
                      onChange={() => setProfile({ ...profile, avatarTone: tone })}
                    />
                    <span>{toneNames[tone]}</span>
                    {profile.avatarTone === tone && <Check size={15} aria-hidden="true" />}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className={styles.divider} />
            <div>
              <h3>Firma predeterminada</h3>
              <p className={styles.help}>
                Se añade al crear una campaña. Podrás editarla antes de enviar.
              </p>
            </div>
            <div>
              <label>
                Texto de la firma
                <textarea
                  name="signature"
                  rows={5}
                  maxLength={1500}
                  aria-describedby="profile-signature-hint"
                  value={profile.signature}
                  placeholder="Nombre y datos de contacto que quieres incluir en tus correos"
                  onChange={(event) => setProfile({ ...profile, signature: event.target.value })}
                />
              </label>
              <small id="profile-signature-hint">
                {profile.signature.length} / 1500 caracteres · Texto sin formato
              </small>
            </div>
            <div className={styles.actions}>
              <button className="button primary" type="submit" disabled={!dirty}>
                <Save size={17} aria-hidden="true" />
                {busy === 'save' ? 'Guardando…' : 'Guardar perfil'}
              </button>
              <button
                className="button secondary"
                type="button"
                disabled={!dirty}
                onClick={() => {
                  setProfile(saved);
                  setError('');
                  setNotice('');
                }}
              >
                Descartar cambios
              </button>
            </div>
          </fieldset>
        </form>
        <div className={styles.side}>
          <section className={`panel ${styles.card}`} aria-labelledby="profile-access-title">
            <div className={styles.sectionHeading}>
              <LockKeyhole size={21} aria-hidden="true" />
              <div>
                <h2 id="profile-access-title">Datos de acceso</h2>
                <p>Correo y permisos de tu cuenta.</p>
              </div>
            </div>
            <dl className={styles.access}>
              <div>
                <dt>Correo de acceso y remitente</dt>
                <dd>{email || 'Sin cuenta real'}</dd>
              </div>
              <div>
                <dt>Permisos</dt>
                <dd>{role === 'admin' ? 'Administrador' : 'Asesor comercial'}</dd>
              </div>
            </dl>
            <p className={styles.help}>
              El administrador gestiona el correo y los permisos. Cambiar tu nombre o cargo conserva
              tu acceso y tus campañas.
            </p>
          </section>
          <form
            className={`panel ${styles.card}`}
            onSubmit={(event) => {
              event.preventDefault();
              void submit('password');
            }}
          >
            <div className={styles.sectionHeading}>
              <KeyRound size={21} aria-hidden="true" />
              <div>
                <h2>Cambiar contraseña</h2>
                <p>La contraseña de acceso a la dashboard.</p>
              </div>
            </div>
            <fieldset className={styles.fields} disabled={!!busy || demo || loading}>
              <label>
                Contraseña actual
                <input
                  type="password"
                  name="currentPassword"
                  autoComplete="current-password"
                  required
                  maxLength={128}
                  value={passwords.currentPassword}
                  onChange={(event) =>
                    setPasswords({ ...passwords, currentPassword: event.target.value })
                  }
                />
              </label>
              <label>
                Nueva contraseña
                <input
                  type="password"
                  name="newPassword"
                  autoComplete="new-password"
                  required
                  minLength={12}
                  maxLength={128}
                  aria-describedby="profile-password-hint"
                  value={passwords.newPassword}
                  onChange={(event) =>
                    setPasswords({ ...passwords, newPassword: event.target.value })
                  }
                />
              </label>
              <p id="profile-password-hint" className={styles.help}>
                De 12 a 128 caracteres. Al cambiarla, se cerrarán tus otras sesiones.
              </p>
              <label>
                Confirmar nueva contraseña
                <input
                  type="password"
                  name="confirmPassword"
                  autoComplete="new-password"
                  required
                  minLength={12}
                  maxLength={128}
                  value={passwords.confirmPassword}
                  onChange={(event) =>
                    setPasswords({ ...passwords, confirmPassword: event.target.value })
                  }
                />
              </label>
              <button className="button secondary" type="submit">
                {busy === 'password' ? 'Actualizando…' : 'Actualizar contraseña'}
              </button>
            </fieldset>
          </form>
          <section className={`panel ${styles.card}`} aria-labelledby="profile-sessions-title">
            <div className={styles.sectionHeading}>
              <MonitorCheck size={21} aria-hidden="true" />
              <div>
                <h2 id="profile-sessions-title">Sesiones activas</h2>
                <p>
                  {sessions === null
                    ? 'Consulta tus accesos abiertos.'
                    : `${sessions} ${sessions === 1 ? 'sesión activa' : 'sesiones activas'}, incluida esta.`}
                </p>
              </div>
            </div>
            <p className={styles.help}>
              Cierra los demás accesos si has utilizado un equipo compartido. Esta sesión
              permanecerá abierta.
            </p>
            <button
              type="button"
              className="button secondary"
              disabled={!!busy || demo || sessions === null || sessions < 2}
              onClick={() => void submit('sessions.revokeOthers')}
            >
              {busy === 'sessions.revokeOthers' ? 'Cerrando sesiones…' : 'Cerrar otras sesiones'}
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}
