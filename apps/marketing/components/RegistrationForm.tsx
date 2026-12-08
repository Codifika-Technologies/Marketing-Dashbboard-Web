'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, MailCheck } from 'lucide-react';
import styles from './Login.module.css';

export default function RegistrationForm({ available }: { available: boolean }) {
  const submitting = useRef(false);
  const feedback = useRef<HTMLDivElement>(null);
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
          <p className={styles.passwordHelp}>
            Te enviaremos un enlace para confirmar tu correo y entrar. No necesitas crear una
            contraseña.
          </p>
          <p className={styles.passwordHelp}>
            Usamos tu nombre y correo para gestionar el acceso. Los intentos de registro se
            conservan hasta 30 días por seguridad.
          </p>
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
            {busy ? 'Enviando enlace…' : 'Crear cuenta y recibir enlace'}
            {!busy && <ArrowRight size={18} aria-hidden="true" />}
          </button>
          {!available && (
            <p className={styles.passwordHelp}>
              El envío del correo de confirmación está pendiente de configuración.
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
        {complete && <MailCheck size={24} aria-hidden="true" />}
        {message}
      </div>
      <div className={styles.registration}>
        <span>{complete ? '¿Necesitas otro enlace?' : '¿Ya tienes una cuenta?'}</span>
        <Link href="/iniciar-sesion" className={styles.registerButton}>
          Iniciar sesión <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </div>
    </>
  );
}
