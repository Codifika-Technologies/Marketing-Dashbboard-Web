'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, ShieldCheck, Eye, EyeOff } from 'lucide-react';
import styles from './Login.module.css';

export default function RegistrationForm({ available }: { available: boolean }) {
  const submitting = useRef(false);
  const feedback = useRef<HTMLDivElement>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [complete, setComplete] = useState(false);
  useEffect(() => {
    if (message) feedback.current?.focus();
  }, [message]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !available) return;
    const form = event.currentTarget;
    submitting.current = true;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/registro', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(new FormData(form))),
      });
      const result: unknown = await response.json();
      const text =
        result &&
        typeof result === 'object' &&
        'message' in result &&
        typeof result.message === 'string'
          ? result.message
          : 'No pudimos completar el registro. Inténtalo de nuevo.';
      if (response.ok) {
        form.reset();
        setComplete(true);
      }
      setMessage(text);
    } catch {
      setMessage('No pudimos conectar. Inténtalo de nuevo.');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      {!complete && (
        <form onSubmit={submit} method="post" aria-busy={busy}>
          <div className={styles.field}>
            <label htmlFor="registration-name">Nombre completo</label>
            <input
              id="registration-name"
              name="name"
              type="text"
              required
              minLength={2}
              maxLength={100}
              autoComplete="name"
              readOnly={busy}
            />
          </div>
          <div className={styles.field}>
            <label htmlFor="registration-email">Correo corporativo</label>
            <input
              id="registration-email"
              name="email"
              type="email"
              required
              maxLength={254}
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              readOnly={busy}
            />
          </div>
          <div className={styles.field}>
            <label htmlFor="registration-password">Contraseña</label>
            <div className={styles.passwordField}>
              <input
                id="registration-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={12}
                maxLength={128}
                autoComplete="new-password"
                aria-describedby="password-help"
                readOnly={busy}
              />
              <button
                type="button"
                className={styles.revealPassword}
                aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                aria-pressed={showPassword}
                aria-controls="registration-password registration-confirm"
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
            <p className={styles.passwordHelp} id="password-help">
              Entre 12 y 128 caracteres.
            </p>
          </div>
          <div className={styles.field}>
            <label htmlFor="registration-confirm">Confirmar contraseña</label>
            <input
              id="registration-confirm"
              name="confirmPassword"
              type={showPassword ? 'text' : 'password'}
              required
              minLength={12}
              maxLength={128}
              autoComplete="new-password"
              readOnly={busy}
            />
          </div>
          <div className={styles.honeypot} aria-hidden="true">
            <label htmlFor="registration-website">Sitio web</label>
            <input
              id="registration-website"
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
            />
          </div>
          <button type="submit" className={styles.submit} disabled={busy || !available}>
            {busy && <span className={styles.spinner} aria-hidden="true" />}
            {busy ? 'Creando cuenta…' : 'Crear cuenta'}
            {!busy && <ArrowRight size={18} aria-hidden="true" />}
          </button>
          {!available && (
            <p className={styles.passwordHelp}>
              El registro todavía no está disponible. Contacta al administrador.
            </p>
          )}
        </form>
      )}
      <div
        ref={feedback}
        role="status"
        tabIndex={-1}
        className={complete ? styles.registrationSuccess : styles.status}
      >
        {complete && <ShieldCheck size={24} aria-hidden="true" />}
        {message}
      </div>
      <div className={styles.registration}>
        <span>{complete ? '¿Tu acceso ya fue aprobado?' : '¿Ya tienes una cuenta?'}</span>
        <Link href="/iniciar-sesion" className={styles.registerButton}>
          Iniciar sesión <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </div>
    </>
  );
}
