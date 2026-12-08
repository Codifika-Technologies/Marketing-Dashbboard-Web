'use client';

import { useEffect, useState } from 'react';
import { RefreshCw, Search, ShieldCheck, MailCheck, Users, Activity } from 'lucide-react';
import type { AccountsSnapshot } from '@/lib/admin-accounts';
import styles from './AccountDirectory.module.css';

const date = (value: string | null) =>
  value
    ? new Intl.DateTimeFormat('es-MX', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'America/Mexico_City',
      }).format(new Date(value))
    : 'Sin acceso registrado';
const outcomes = {
  registration_received: 'Solicitud recibida',
  link_requested: 'Enlace solicitado',
  invalid_input: 'Datos no válidos',
  rate_limited: 'Límite de intentos',
  delivery_failed: 'Envío no completado',
  bot_blocked: 'Formulario automatizado bloqueado',
};

export default function AccountDirectory() {
  const [data, setData] = useState<AccountsSnapshot | null>(null);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [reviewing, setReviewing] = useState('');
  const [feedback, setFeedback] = useState('');
  async function review(userId: string, action: 'approve' | 'reject' | 'suspend') {
    if (reviewing) return;
    setReviewing(userId);
    setError('');
    setFeedback('');
    try {
      const response = await fetch('/api/usuarios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, action }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || 'No pudimos actualizar el acceso.');
      setFeedback(result.message);
      setRevision((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos actualizar el acceso.');
    } finally {
      setReviewing('');
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(
      async () => {
        setBusy(true);
        setError('');
        try {
          const response = await fetch(
            `/api/usuarios?q=${encodeURIComponent(query)}&page=${page}`,
            { cache: 'no-store', signal: controller.signal },
          );
          if (!response.ok)
            throw new Error(
              response.status === 403
                ? 'Solo el administrador puede consultar esta información.'
                : 'No pudimos cargar los usuarios. Vuelve a intentarlo.',
            );
          const snapshot: AccountsSnapshot = await response.json();
          setData(snapshot);
        } catch (cause) {
          if (!controller.signal.aborted)
            setError(cause instanceof Error ? cause.message : 'No pudimos cargar los usuarios.');
        } finally {
          if (!controller.signal.aborted) setBusy(false);
        }
      },
      query ? 250 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, page, revision]);
  return (
    <section className={styles.directory} aria-label="Administración de usuarios" aria-busy={busy}>
      <div className={styles.summary}>
        {[
          { label: 'Registros recibidos', value: data?.stats.registered, icon: Users },
          { label: 'Pendientes de aprobación', value: data?.stats.pending, icon: MailCheck },
          { label: 'Con sesión vigente', value: data?.stats.sessions, icon: ShieldCheck },
          { label: 'Intentos en 24 horas', value: data?.stats.attemptsToday, icon: Activity },
        ].map(({ label, value, icon: Icon }) => (
          <div key={label} className={styles.metric}>
            <Icon size={20} aria-hidden="true" />
            <strong>{value ?? '—'}</strong>
            <span>{label}</span>
          </div>
        ))}
      </div>
      <div className={`panel ${styles.panel}`}>
        <div className={styles.toolbar}>
          <div>
            <h2>Usuarios y acceso</h2>
            <p>Aprueba nuevas cuentas o suspende el acceso de los asesores.</p>
          </div>
          <button
            type="button"
            className="button secondary"
            onClick={() => setRevision((value) => value + 1)}
            disabled={busy}
          >
            <RefreshCw size={16} aria-hidden="true" />
            Actualizar
          </button>
        </div>
        <label className={styles.search}>
          <Search size={18} aria-hidden="true" />
          <span className="sr-only">Buscar usuarios por nombre o correo</span>
          <input
            value={query}
            maxLength={80}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(1);
            }}
            placeholder="Buscar nombre o correo"
            type="search"
          />
        </label>
        <p className={styles.explanation}>
          Una sesión vigente no indica que la persona esté en línea. La aprobación es manual y no
          verifica el control del correo. Comprueba que cada solicitud corresponda a tu equipo.
        </p>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        <p role="status" className={styles.status}>
          {feedback ||
            (busy ? 'Cargando usuarios…' : data ? `${data.total} registros encontrados.` : '')}
        </p>
        <div
          className={styles.tableWrap}
          tabIndex={0}
          role="region"
          aria-label="Listado de usuarios"
        >
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Usuario</th>
                <th scope="col">Registro</th>
                <th scope="col">Correo</th>
                <th scope="col">Acceso</th>
                <th scope="col">Último inicio de sesión</th>
                <th scope="col">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {data?.accounts.map((account) => (
                <tr key={account.id}>
                  <td>
                    <strong>{account.name}</strong>
                    <span>{account.email}</span>
                    <small>{account.role === 'admin' ? 'Administrador' : 'Asesor'}</small>
                  </td>
                  <td>{date(account.registeredAt)}</td>
                  <td>
                    <span className={account.emailVerified ? styles.confirmed : styles.pending}>
                      {account.emailVerified ? 'Confirmado' : 'Sin verificación'}
                    </span>
                  </td>
                  <td>
                    {
                      {
                        pending: 'Pendiente de aprobación',
                        approved: 'Aprobado',
                        rejected: 'Rechazado',
                        suspended: 'Suspendido',
                      }[account.accessStatus]
                    }
                    {!account.hasPassword && (
                      <small>Sin contraseña. Requiere configuración privada.</small>
                    )}
                    {account.activeSessions > 0 && (
                      <span>
                        {account.activeSessions} sesión{account.activeSessions === 1 ? '' : 'es'}{' '}
                        vigente{account.activeSessions === 1 ? '' : 's'}
                      </span>
                    )}
                  </td>
                  <td>{date(account.lastLoginAt)}</td>
                  <td>
                    <div className={styles.actions}>
                      {account.canReview ? (
                        <>
                          {account.accessStatus !== 'approved' && (
                            <button
                              className="button secondary"
                              disabled={Boolean(reviewing) || busy}
                              onClick={() => review(account.id, 'approve')}
                              aria-label={`Aprobar acceso de ${account.name}`}
                            >
                              Aprobar
                            </button>
                          )}
                          {account.accessStatus === 'pending' && (
                            <button
                              className="button secondary"
                              disabled={Boolean(reviewing) || busy}
                              onClick={() => review(account.id, 'reject')}
                              aria-label={`Rechazar acceso de ${account.name}`}
                            >
                              Rechazar
                            </button>
                          )}
                          {account.accessStatus === 'approved' && (
                            <button
                              className="button secondary"
                              disabled={Boolean(reviewing) || busy}
                              onClick={() => review(account.id, 'suspend')}
                              aria-label={`Suspender acceso de ${account.name}`}
                            >
                              Suspender
                            </button>
                          )}
                        </>
                      ) : (
                        <small>Gestión privada</small>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data?.accounts.length === 0 && (
            <p className={styles.empty}>No hay usuarios con esos criterios.</p>
          )}
        </div>
        <nav className={styles.pagination} aria-label="Paginación de usuarios">
          <button
            type="button"
            className="button secondary"
            disabled={busy || page === 1}
            onClick={() => setPage((value) => value - 1)}
          >
            Anterior
          </button>
          <span>
            Página {page} de {data?.pages || 1}
          </span>
          <button
            type="button"
            className="button secondary"
            disabled={busy || !data || page >= data.pages}
            onClick={() => setPage((value) => value + 1)}
          >
            Siguiente
          </button>
        </nav>
      </div>
      <div className={`panel ${styles.panel}`}>
        <h2>Intentos de registro</h2>
        <p className={styles.explanation}>
          Últimos 50 intentos conservados durante un máximo de 30 días y 5,000 eventos. El correo
          indicado puede no estar confirmado. No se guardan contraseñas, enlaces de acceso ni
          contenido del formulario.
        </p>
        <div
          className={styles.tableWrap}
          tabIndex={0}
          role="region"
          aria-label="Intentos de registro"
        >
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Fecha</th>
                <th scope="col">Correo indicado</th>
                <th scope="col">Resultado</th>
              </tr>
            </thead>
            <tbody>
              {data?.attempts.map((attempt) => (
                <tr key={attempt.id}>
                  <td>{date(attempt.createdAt)}</td>
                  <td>{attempt.email || 'Sin correo válido'}</td>
                  <td>{outcomes[attempt.outcome]}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {data?.attempts.length === 0 && (
            <p className={styles.empty}>Aún no se han recibido intentos de registro.</p>
          )}
        </div>
      </div>
    </section>
  );
}
