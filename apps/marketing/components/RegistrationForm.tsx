'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Check, Eye, EyeOff } from 'lucide-react';
import styles from './Login.module.css';

export default function RegistrationForm({ available }: { available: boolean }) {
  const submitting = useRef(false);
  const feedback = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState('');
  const [complete, setComplete] = useState(false);
  useEffect(() => {
    if (message) feedback.current?.focus();
  }, [message]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !available) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const confirmation = form.elements.namedItem('confirmPassword') as HTMLInputElement;
    confirmation.setCustomValidity(
      data.get('password') === data.get('confirmPassword')
        ? ''
        : 'Las contraseñas deben coincidir.',
    );
    if (!form.reportValidity()) return;
    submitting.current = true;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/registro', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(data)),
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
        setShowPassword(false);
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
          {(['password', 'confirmPassword'] as const).map((name, index) => (
            <div key={name} className={styles.field}>
              <label htmlFor={`registration-${name}`}>
                {index ? 'Confirmar contraseña' : 'Contraseña'}
              </label>
              <div className={styles.passwordField}>
                <input
                  id={`registration-${name}`}
                  name={name}
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={12}
                  maxLength={128}
                  autoComplete="new-password"
                  aria-describedby={index ? undefined : 'registration-password-help'}
                  readOnly={busy}
                  onInput={(event) => {
                    event.currentTarget.setCustomValidity('');
                    const confirmation =
                      event.currentTarget.form?.elements.namedItem('confirmPassword');
                    if (confirmation instanceof HTMLInputElement)
                      confirmation.setCustomValidity('');
                  }}
                />
                {index === 0 && (
                  <button
                    type="button"
                    className={styles.revealPassword}
                    disabled={busy}
                    aria-label={showPassword ? 'Ocultar contraseñas' : 'Mostrar contraseñas'}
                    aria-pressed={showPassword}
                    aria-controls="registration-password registration-confirmPassword"
                    onClick={() => setShowPassword(!showPassword)}
                  >
                    {showPassword ? (
                      <EyeOff size={18} aria-hidden="true" />
                    ) : (
                      <Eye size={18} aria-hidden="true" />
                    )}
                  </button>
                )}
              </div>
              {index === 0 && (
                <p className={styles.passwordHelp} id="registration-password-help">
                  Entre 12 y 128 caracteres.
                </p>
              )}
            </div>
          ))}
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
            {busy ? 'Creando tu cuenta…' : 'Crear cuenta'}
            {!busy && <ArrowRight size={18} aria-hidden="true" />}
          </button>
          {!available && (
            <p className={styles.passwordHelp}>
              El registro todavía no está disponible en este entorno.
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
        {complete && <Check size={20} aria-hidden="true" />}
        {message}
      </div>
      <div className={styles.registration}>
        <span>{complete ? 'Volver a tu espacio' : '¿Ya tienes una cuenta?'}</span>
        <Link href="/iniciar-sesion" className={styles.registerButton}>
          Iniciar sesión <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </div>
    </>
  );
}
