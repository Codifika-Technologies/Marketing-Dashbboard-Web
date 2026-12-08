'use client';
import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, ArrowUpRight, Eye, EyeOff } from 'lucide-react';
import LoginWave from './LoginWave';
import RegistrationForm from './RegistrationForm';
import styles from './Login.module.css';
const supportHref = 'mailto:javier.vidal@codifika.net?subject=Solicitud%20de%20acceso%20comercial';
export default function Login({
  local,
  mailReady,
  registration = false,
  linkError = false,
}: {
  local: boolean;
  mailReady: boolean;
  registration?: boolean;
  linkError?: boolean;
}) {
  const router = useRouter();
  const submitting = useRef(false);
  const [navigating, startTransition] = useTransition();
  const [passwordMode, setPasswordMode] = useState(local && !mailReady),
    [showPassword, setShowPassword] = useState(false),
    [sending, setSending] = useState(false),
    [message, setMessage] = useState(
      linkError
        ? 'El enlace caducó, ya se utilizó o no es válido. Solicita otro enlace para entrar.'
        : '',
    );
  const busy = sending || navigating;
  const accessAvailable = local || mailReady;
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || busy) return;
    submitting.current = true;
    setSending(true);
    setMessage('');
    const data = new FormData(event.currentTarget);
    try {
      const response = await fetch(`/api/auth/sign-in/${passwordMode ? 'email' : 'magic-link'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: data.get('email'),
          ...(passwordMode ? { password: data.get('password') } : { callbackURL: '/' }),
        }),
      });
      if (!response.ok) {
        setMessage(
          response.status === 503
            ? 'El acceso por correo aún no está disponible. Contacta al administrador o explora la demostración.'
            : 'No fue posible iniciar sesión. Revisa los datos o solicita acceso al administrador.',
        );
        return;
      }
      if (passwordMode) {
        startTransition(() => {
          router.replace('/');
          router.refresh();
        });
        return;
      }
      setMessage(
        'Si tu correo está autorizado, recibirás un enlace de acceso válido durante cinco minutos.',
      );
    } catch {
      setMessage('No pudimos conectar. Inténtalo de nuevo.');
    } finally {
      submitting.current = false;
      setSending(false);
    }
  }
  return (
    <main className={`${styles.page} ${registration ? styles.registrationPage : ''}`}>
      <section className={styles.identity} aria-label="Codifika Marketing">
        <a
          href={
            process.env.NEXT_PUBLIC_WEBSITE_URL ||
            (process.env.NODE_ENV === 'development'
              ? 'http://127.0.0.1:3000'
              : 'https://codifika.net')
          }
          className={styles.brand}
        >
          <Image src="/images/codifika-symbol.webp" alt="" width={44} height={44} unoptimized />
          <span>
            CODIFIKA TECHNOLOGIES <small>LIBERTAD DIGITAL</small>
          </span>
          <span className="sr-only"> — volver al sitio web</span>
        </a>
        <div className={styles.intro}>
          <span className={styles.eyebrow}>MARKETING / WORKSPACE</span>
          <h2 id="commercial-intro-title">
            El trabajo en equipo.
            <br />
            En otro nivel.
          </h2>
          <p>
            Un espacio para gestionar relaciones, conectar oportunidades y construir mejores
            resultados.
          </p>
        </div>
        <LoginWave />
        <p className={styles.identityFooter}>Tecnología al servicio de las personas.</p>
      </section>
      <section className={styles.access} aria-labelledby="commercial-login-title">
        <div className={styles.privatePortal}>
          <span aria-hidden="true" /> Portal privado de Codifika
        </div>
        <div className={`${styles.formArea} ${registration ? styles.registrationForm : ''}`}>
          <span className={styles.eyebrow}>TU ESPACIO DE TRABAJO</span>
          <h1 id="commercial-login-title">
            {registration ? 'Crear una cuenta' : 'Iniciar sesión'}
          </h1>
          <p className={styles.description} id="commercial-login-description">
            {registration
              ? 'Confirma tu correo y entra directamente a tu espacio como asesor.'
              : !accessAvailable
                ? 'Solicita tu acceso al administrador de Codifika para entrar a este espacio.'
                : passwordMode
                  ? 'Introduce tus credenciales corporativas para acceder a tu cuenta.'
                  : 'Accede con un enlace seguro enviado a tu correo corporativo autorizado.'}
          </p>
          {registration ? (
            <RegistrationForm available={mailReady} />
          ) : (
            <>
              {accessAvailable ? (
                <form onSubmit={submit} method="post" aria-busy={busy}>
                  <div className={styles.field}>
                    <label htmlFor="commercial-email">Correo corporativo</label>
                    <input
                      id="commercial-email"
                      required
                      type="email"
                      name="email"
                      autoComplete="email"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder="nombre@codifika.net"
                      maxLength={254}
                      readOnly={busy}
                    />
                  </div>
                  {passwordMode && (
                    <div className={styles.field}>
                      <label htmlFor="commercial-password">Contraseña</label>
                      <div className={styles.passwordField}>
                        <input
                          id="commercial-password"
                          required
                          name="password"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="current-password"
                          placeholder="Introduce tu contraseña"
                          minLength={12}
                          maxLength={128}
                          readOnly={busy}
                        />
                        <button
                          type="button"
                          className={styles.revealPassword}
                          aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                          aria-pressed={showPassword}
                          aria-controls="commercial-password"
                          disabled={busy}
                          onClick={() => setShowPassword(!showPassword)}
                        >
                          {showPassword ? (
                            <EyeOff size={18} aria-hidden="true" />
                          ) : (
                            <Eye size={18} aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </div>
                  )}
                  <button
                    className={styles.submit}
                    disabled={busy || (!passwordMode && !mailReady)}
                  >
                    {busy && <span className={styles.spinner} aria-hidden="true" />}
                    {navigating
                      ? 'Abriendo tu panel…'
                      : sending
                        ? passwordMode
                          ? 'Validando acceso…'
                          : 'Enviando enlace…'
                        : passwordMode
                          ? 'Acceder a mi espacio'
                          : 'Recibir enlace de acceso'}
                    {!busy && <ArrowRight size={18} aria-hidden="true" />}
                  </button>
                </form>
              ) : (
                <a className={styles.submit} href={supportHref}>
                  Solicitar acceso <ArrowUpRight size={18} aria-hidden="true" />
                </a>
              )}
              <p role="status" className={styles.status}>
                {busy
                  ? navigating
                    ? 'Abriendo tu panel comercial.'
                    : 'Procesando tu solicitud de acceso.'
                  : message}
              </p>
              {local && mailReady && (
                <button
                  type="button"
                  className={styles.mode}
                  disabled={busy}
                  onClick={() => {
                    setPasswordMode(!passwordMode);
                    setShowPassword(false);
                    setMessage('');
                  }}
                >
                  {passwordMode
                    ? 'Acceder mediante enlace de correo'
                    : 'Acceder con contraseña local'}
                </button>
              )}
              <div className={styles.registration}>
                <span>¿Aún no tienes cuenta?</span>
                <Link href="/registro" className={styles.registerButton}>
                  Registrarme <ArrowRight size={16} aria-hidden="true" />
                </Link>
              </div>
            </>
          )}
        </div>
        <footer className={styles.bottom}>
          <span>© Codifika Technologies</span>
          <span>Acceso corporativo</span>
        </footer>
      </section>
    </main>
  );
}
