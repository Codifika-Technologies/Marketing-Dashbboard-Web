'use client';
import { useState, useEffect, type ReactNode } from 'react';
import MetricValue from './MetricValue';
import CampaignStudio from './CampaignStudio';
import AccountDirectory from './AccountDirectory';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  Users,
  ChartNoAxesCombined,
  FolderOpen,
  Mail,
  Settings,
  LogOut,
  Menu,
  X,
  Search,
  Plus,
  Upload,
  FileText,
  Download,
  Check,
  ShieldCheck,
  CalendarDays,
  BriefcaseBusiness,
  RefreshCw,
  Layers,
  ContactRound,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { DashboardData, Lead } from '@/lib/business';

type View = 'overview' | 'leads' | 'sales' | 'files' | 'campaigns' | 'settings' | 'accounts';
type ActorView = { name: string; email: string; role: 'admin' | 'advisor'; userId: string };
const navigation: { id: View; label: string; icon: LucideIcon }[] = [
  { id: 'overview', label: 'Resumen', icon: LayoutDashboard },
  { id: 'leads', label: 'Leads y contactos', icon: ContactRound },
  { id: 'sales', label: 'Ventas', icon: ChartNoAxesCombined },
  { id: 'files', label: 'Archivos', icon: FolderOpen },
  { id: 'campaigns', label: 'Envíos masivos', icon: Mail },
  { id: 'settings', label: 'Configuración', icon: Settings },
];
const statusLabels: Record<string, string> = {
  new: 'Nuevo',
  qualified: 'Calificado',
  proposal: 'Propuesta',
  won: 'Ganado',
  lost: 'Perdido',
  closed: 'Cerrado',
  pending_booking: 'Por agendar',
  scheduled: 'Agendado',
  draft: 'Borrador',
  queued: 'En cola',
  sending: 'En proceso',
  completed: 'Procesado',
  needs_review: 'Revisión necesaria',
  paused: 'En pausa',
};
const mxn = (value: number) =>
  new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
    maximumFractionDigits: 0,
  }).format(value / 100);
const date = (value: string) =>
  new Intl.DateTimeFormat('es-MX', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'America/Mexico_City',
  }).format(new Date(value));
const initials = (value: string) =>
  value
    .split(' ')
    .slice(0, 2)
    .map((n) => n[0])
    .join('')
    .toUpperCase();
function Badge({ status }: { status: string }) {
  return (
    <span className={`badge status-${status}`}>{statusLabels[status] || 'En seguimiento'}</span>
  );
}
function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="empty-state">
      <Layers aria-hidden="true" size={28} />
      <p>{children}</p>
    </div>
  );
}
export default function Dashboard({
  initial,
  actor,
  providerReady,
  demo = false,
  initialView = 'overview',
  demoControls,
  demoCampaigns,
  demoCampaignCount = 0,
}: {
  initial: DashboardData;
  actor: ActorView;
  providerReady: boolean;
  demo?: boolean;
  initialView?: 'overview' | 'campaigns';
  demoControls?: ReactNode;
  demoCampaigns?: ReactNode;
  demoCampaignCount?: number;
}) {
  const router = useRouter();
  const availableNavigation =
    actor.role === 'admin' && !demo
      ? [...navigation, { id: 'accounts' as const, label: 'Usuarios', icon: Users }]
      : navigation;
  const [data, setData] = useState(initial),
    [view, setView] = useState<View>(initialView),
    [mobile, setMobile] = useState(false),
    [query, setQuery] = useState(''),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [newLead, setNewLead] = useState(false),
    [selected, setSelected] = useState<Lead | null>(null),
    [emailText, setEmailText] = useState('');
  useEffect(() => {
    if (!mobile || !window.matchMedia('(max-width:760px)').matches) return;
    const sidebar = document.querySelector<HTMLElement>('.sidebar');
    if (!sidebar) return;
    const focusable = () =>
      Array.from(sidebar.querySelectorAll<HTMLElement>('a[href],button:not(:disabled)'));
    focusable()[0]?.focus();
    function key(event: KeyboardEvent) {
      if (!window.matchMedia('(max-width:760px)').matches) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        setMobile(false);
      }
      if (event.key === 'Tab') {
        const list = focusable(),
          first = list[0],
          last = list[list.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    }
    const resize = () => {
      if (!window.matchMedia('(max-width:760px)').matches) setMobile(false);
    };
    window.addEventListener('resize', resize);
    document.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('resize', resize);
      document.removeEventListener('keydown', key);
      document.querySelector<HTMLButtonElement>('.mobile-toggle')?.focus({ preventScroll: true });
    };
  }, [mobile]);
  useEffect(() => {
    if (view !== 'leads' || (!selected && !newLead)) return;
    const section = document.querySelector<HTMLElement>(
      newLead ? 'section[aria-label="Nuevo lead"]' : 'section[aria-label="Seguimiento del lead"]',
    );
    if (!section) return;
    section.scrollIntoView({ block: 'start', behavior: 'instant' });
    const field = section.querySelector<HTMLElement>(
      'input:not(:disabled),select:not(:disabled),textarea:not(:disabled)',
    );
    if (field) field.focus({ preventScroll: true });
  }, [view, selected, newLead]);
  useEffect(() => {
    if (demo || view !== 'campaigns') return;
    const abort = new AbortController();
    let active = false;
    const update = async () => {
      if (document.hidden || active) return;
      active = true;
      try {
        const response = await fetch('/api/workspace', { cache: 'no-store', signal: abort.signal });
        if (response.ok) setData(await response.json());
      } catch {
        /* Keep the last snapshot when connectivity is temporarily lost. */
      } finally {
        active = false;
      }
    };
    const timer = setInterval(() => void update(), 4000);
    return () => {
      clearInterval(timer);
      abort.abort();
    };
  }, [demo, view]);
  function updateDemoLeads(transform: (leads: Lead[]) => Lead[]) {
    setData((current) => {
      const list = transform(current.leads);
      return {
        ...current,
        leads: list,
        stats: {
          leads: list.length,
          won: list.filter((l) => l.status === 'won').length,
          active: list.filter((l) => !['won', 'lost', 'closed'].includes(l.status)).length,
          revenueCents: list
            .filter((l) => l.status === 'won')
            .reduce((sum, l) => sum + l.amountCents, 0),
        },
      };
    });
  }
  function downloadDemoFile(name: string) {
    const text = name.endsWith('.csv')
      ? 'nombre,correo\n' +
        Array.from(
          { length: 12 },
          (_, i) => `Contacto de ejemplo ${i + 1},contacto-${i + 1}@example.test`,
        ).join('\n')
      : 'Documento ficticio de demostración.\nObjetivo: presentar software, ERP e integraciones de ejemplo.';
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const ownContacts = data.contacts.filter((c) => c.ownerId === actor.userId);
  const filtered = data.leads.filter((lead) =>
    `${lead.name} ${lead.email} ${lead.company} ${lead.solution}`
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  function navigate(next: View) {
    setView(next);
    setMobile(false);
    setMessage('');
    setQuery('');
    setSelected(null);
    setNewLead(false);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  async function request(input: Record<string, unknown>) {
    const response = await fetch('/api/workspace', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || 'No pudimos completar la operación.');
    return result;
  }
  async function refresh() {
    const response = await fetch('/api/workspace', { cache: 'no-store' });
    if (!response.ok) throw new Error('La sesión expiró o el servicio no está disponible.');
    const next = (await response.json()) as DashboardData;
    setData(next);
    return next;
  }
  async function action(task: () => Promise<void>) {
    if (demo) return;
    setBusy(true);
    setMessage('');
    try {
      await task();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No pudimos completar la operación.');
    } finally {
      setBusy(false);
    }
  }
  async function upload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const element = event.currentTarget;
    await action(async () => {
      const response = await fetch('/api/archivos', { method: 'POST', body: form });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message);
      await refresh();
      element.reset();
      setMessage('Archivo guardado en tu espacio privado.');
    });
  }
  async function extract(id: string) {
    await action(async () => {
      const result = await request({ action: 'file.extract', id });
      setEmailText(result.emails.join('\n'));
      navigate('campaigns');
      setMessage(
        result.emails.length
          ? `${result.emails.length} correos únicos extraídos. Revisa la lista antes de importar. ${result.duplicates} duplicados omitidos.`
          : 'No se encontraron correos en el texto. Los PDF escaneados requieren OCR antes de importarlos.',
      );
    });
  }
  async function logout() {
    await action(async () => {
      const response = await fetch('/api/auth/sign-out', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (!response.ok) throw new Error('No pudimos cerrar la sesión.');
      router.replace('/iniciar-sesion');
      router.refresh();
    });
  }
  const title = availableNavigation.find((item) => item.id === view)?.label || 'Resumen';
  return (
    <div className="workspace">
      <a className="skip-link" href="#workspace-content">
        Ir al contenido
      </a>
      {mobile && (
        <button
          aria-label="Cerrar navegación"
          className="sidebar-scrim"
          onClick={() => setMobile(false)}
        />
      )}
      <aside
        className={`sidebar ${mobile ? 'is-open' : ''}`}
        aria-label="Navegación comercial"
        role={mobile ? 'dialog' : undefined}
        aria-modal={mobile ? true : undefined}
      >
        {mobile && (
          <button
            type="button"
            className="sidebar-close"
            aria-label="Cerrar menú de navegación"
            onClick={() => setMobile(false)}
          >
            <X size={18} aria-hidden="true" />
          </button>
        )}
        <a href={demo ? '/vista-previa' : '/'} className="brand">
          <Image src="/images/codifika-symbol.webp" alt="" width={38} height={38} />
          <span>
            codifika<span>MARKETING</span>
          </span>
        </a>
        <div className="workspace-label">ESPACIO COMERCIAL</div>
        <nav>
          {availableNavigation.map((item) => (
            <button
              key={item.id}
              aria-current={view === item.id ? 'page' : undefined}
              onClick={() => navigate(item.id)}
            >
              <item.icon size={20} aria-hidden="true" />
              {item.label}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-note">
            <ShieldCheck aria-hidden="true" size={20} />
            <p>
              {demo ? 'Explora a tu ritmo' : 'Tu información, protegida'}
              <span>{demo ? 'Simulación · Datos ficticios' : 'Sesión y archivos privados'}</span>
            </p>
          </div>
          <div className="profile">
            <span className="avatar">{initials(actor.name)}</span>
            <div>
              <strong>{actor.name}</strong>
              <span>
                {demo
                  ? 'Vista previa'
                  : actor.role === 'admin'
                    ? 'Administrador'
                    : 'Asesor comercial'}
              </span>
            </div>
          </div>
          {demo ? (
            <a className="sidebar-login" href="/iniciar-sesion">
              Ir al acceso de asesores
            </a>
          ) : (
            <button className="logout" onClick={logout} disabled={busy}>
              <LogOut size={18} aria-hidden="true" />
              Cerrar sesión
            </button>
          )}
        </div>
      </aside>
      <div className="workspace-main">
        <header className="topbar">
          <div className="breadcrumb">
            <button
              className="mobile-toggle"
              aria-label={mobile ? 'Cerrar menú' : 'Abrir menú'}
              aria-expanded={mobile}
              onClick={() => setMobile(!mobile)}
            >
              {mobile ? <X /> : <Menu />}
            </button>
            <span>Espacio comercial</span>
            <span className="breadcrumb-divider">/</span>
            <strong>{title}</strong>
          </div>
          <div className="topbar-actions">
            <span className="connection-dot" />
            {demo ? 'Demostración' : 'Sesión privada'}
            <span className="small-avatar">{initials(actor.name)}</span>
          </div>
        </header>
        <main id="workspace-content" tabIndex={-1}>
          <div className="page-heading">
            <div>
              <span className="eyebrow">TU NEGOCIO, CONECTADO</span>
              <h1>{view === 'overview' ? `Hola, ${actor.name.split(' ')[0]}.` : title}</h1>
              <p>
                {view === 'overview'
                  ? 'Una mirada clara a las oportunidades que estás construyendo.'
                  : (
                      {
                        leads: 'Cada conversación, con su siguiente paso.',
                        sales: 'Da seguimiento al valor de tus oportunidades.',
                        files: 'Documentos privados y contactos listos para revisar.',
                        campaigns: 'Prepara mensajes relevantes para tus contactos autorizados.',
                        settings: 'El estado de tu espacio y sus conexiones.',
                        accounts: 'Registro, aprobación y actividad de acceso del equipo.',
                      } as Record<string, string>
                    )[view]}
              </p>
            </div>
            <div className="heading-actions">
              {!demo && (
                <a href="/vista-previa" className="button secondary">
                  Ver demostración
                </a>
              )}
              {view === 'overview' ? (
                <span className="date-label">
                  <CalendarDays size={17} aria-hidden="true" />
                  {date(data.snapshot)}
                </span>
              ) : null}
              <button
                className="button primary"
                onClick={() => {
                  navigate('leads');
                  setSelected(null);
                  setNewLead(true);
                }}
              >
                <Plus size={18} aria-hidden="true" />
                Nuevo lead
              </button>
            </div>
          </div>
          {demo && (
            <div className="demo-banner">
              <ShieldCheck size={19} aria-hidden="true" />
              <p>
                <strong>Vista de demostración.</strong> Todos los registros e importes son
                ficticios. Puedes practicar campañas; ningún correo se envía y los cambios no se
                guardan en el sistema real.
              </p>
            </div>
          )}
          {demoControls}
          <div className="message" role="status" aria-live="polite">
            {message}
          </div>
          <div className="view-content" key={view}>
            {view === 'accounts' && actor.role === 'admin' && !demo && <AccountDirectory />}
            {(view === 'overview' || view === 'sales') && (
              <>
                <div className="metric-grid">
                  <Metric
                    label="Leads registrados"
                    value={String(data.stats.leads)}
                    icon={Users}
                    caption="Solicitudes recibidas"
                  />
                  <Metric
                    label="Oportunidades activas"
                    value={String(data.stats.active)}
                    icon={BriefcaseBusiness}
                    caption="Seguimiento en curso"
                  />
                  <Metric
                    label="Ventas ganadas"
                    value={String(data.stats.won)}
                    icon={Check}
                    caption="Registradas en tu cartera"
                  />
                  <Metric
                    label="Valor ganado"
                    value={mxn(data.stats.revenueCents)}
                    icon={ChartNoAxesCombined}
                    caption="MXN · Importes registrados"
                  />
                </div>
                <div className="chart-grid">
                  <ActivityChart leads={data.leads} snapshot={data.snapshot} />
                  <PipelineChart leads={data.leads} />
                </div>
              </>
            )}
            {view === 'overview' && (
              <>
                <section className="panel">
                  <div className="panel-heading">
                    <div>
                      <h2>Últimas oportunidades</h2>
                      <p>El siguiente paso empieza con una conversación.</p>
                    </div>
                    <button className="text-button" onClick={() => navigate('leads')}>
                      Ver todos los leads
                    </button>
                  </div>
                  <LeadTable
                    leads={data.leads.slice(0, 5)}
                    onSelect={(lead) => {
                      navigate('leads');
                      setSelected(lead);
                    }}
                  />
                </section>
                <div className="quick-grid">
                  <button className="quick-card" onClick={() => navigate('files')}>
                    <span className="round-icon">
                      <FolderOpen aria-hidden="true" />
                    </span>
                    <span>
                      <strong>Tu biblioteca comercial</strong>
                      <span>{data.files.length} archivos disponibles en tu espacio</span>
                    </span>
                  </button>
                  <button className="quick-card" onClick={() => navigate('campaigns')}>
                    <span className="round-icon violet">
                      <Mail aria-hidden="true" />
                    </span>
                    <span>
                      <strong>Conversaciones a escala</strong>
                      <span>
                        {demo ? demoCampaignCount : data.campaigns.length} campañas ·{' '}
                        {data.contacts.length} contactos registrados
                      </span>
                    </span>
                  </button>
                </div>
              </>
            )}
            {view === 'sales' && (
              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <h2>Valor de las oportunidades</h2>
                    <p>
                      Los importes se actualizan desde el seguimiento de cada lead. No representan
                      facturación cobrada.
                    </p>
                  </div>
                </div>
                <LeadTable
                  leads={data.leads.filter((l) =>
                    ['qualified', 'proposal', 'won'].includes(l.status),
                  )}
                  onSelect={(lead) => {
                    navigate('leads');
                    setSelected(lead);
                  }}
                  showValue
                />
              </section>
            )}
            {view === 'leads' && (
              <>
                <section className="panel">
                  <div className="panel-heading">
                    <div>
                      <h2>Tu cartera de contactos</h2>
                      <p>
                        Solo oportunidades asignadas a tu perfil · Hasta 1,000 registros recientes
                      </p>
                    </div>
                    <label className="search-field">
                      <Search size={18} aria-hidden="true" />
                      <span className="sr-only">Buscar leads</span>
                      <input
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder="Buscar nombre, empresa o correo"
                      />
                    </label>
                  </div>
                  <LeadTable
                    leads={filtered}
                    onSelect={(lead) => {
                      setNewLead(false);
                      setSelected(lead);
                    }}
                    showValue
                  />
                </section>
                {newLead && (
                  <section className="panel form-panel" aria-label="Nuevo lead">
                    <div className="panel-heading">
                      <h2>Registra una oportunidad</h2>
                      <button
                        className="icon-button"
                        aria-label="Cerrar formulario"
                        onClick={() => setNewLead(false)}
                      >
                        <X />
                      </button>
                    </div>
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        const values = Object.fromEntries(new FormData(event.currentTarget));
                        if (demo) {
                          const agentId = String(values.agentId || actor.userId);
                          updateDemoLeads((list) => [
                            {
                              id: crypto.randomUUID(),
                              name: String(values.name),
                              email: String(values.email),
                              company: String(values.company || ''),
                              solution: 'Demostración',
                              message: String(values.message),
                              status: 'new',
                              agentId,
                              agentName:
                                data.agents.find((a) => a.id === agentId)?.name || actor.name,
                              createdAt: data.snapshot,
                              amountCents: 0,
                              note: '',
                            },
                            ...list,
                          ]);
                          setNewLead(false);
                          setMessage('Lead ficticio agregado a esta demostración.');
                          return;
                        }
                        void action(async () => {
                          await request({ action: 'lead.create', ...values });
                          await refresh();
                          setNewLead(false);
                          setMessage('Lead registrado y asignado.');
                        });
                      }}
                    >
                      <fieldset disabled={busy} className="form-grid">
                        <label>
                          Nombre
                          <input name="name" required minLength={2} maxLength={100} />
                        </label>
                        <label>
                          Correo
                          <input name="email" required type="email" maxLength={254} />
                        </label>
                        <label>
                          Empresa
                          <input name="company" maxLength={120} />
                        </label>
                        <label className="wide">
                          Contexto de la oportunidad
                          <textarea
                            name="message"
                            required
                            minLength={15}
                            maxLength={3000}
                            rows={3}
                          />
                        </label>
                        <label className="check-label wide">
                          <input type="checkbox" name="consent" value="yes" required />
                          Cuento con autorización para registrar y dar seguimiento a este contacto.
                        </label>
                        <div className="wide">
                          <button className="button primary">Guardar lead</button>
                        </div>
                      </fieldset>
                    </form>
                  </section>
                )}
                {selected && (
                  <section className="panel form-panel" aria-label="Seguimiento del lead">
                    <div className="panel-heading">
                      <div>
                        <h2>{selected.name}</h2>
                        <p>
                          {selected.email} · {selected.company || 'Sin empresa registrada'}
                        </p>
                      </div>
                      <button
                        className="icon-button"
                        aria-label="Cerrar seguimiento"
                        onClick={() => setSelected(null)}
                      >
                        <X />
                      </button>
                    </div>
                    <p className="lead-context">{selected.message}</p>
                    <form
                      key={selected.id}
                      onSubmit={(event) => {
                        event.preventDefault();
                        const values = Object.fromEntries(new FormData(event.currentTarget));
                        if (demo) {
                          updateDemoLeads((list) =>
                            list.map((l) =>
                              l.id === selected.id
                                ? {
                                    ...l,
                                    status: String(values.status),
                                    note: String(values.note || ''),
                                    amountCents: Math.round(Number(values.amount) * 100),
                                  }
                                : l,
                            ),
                          );
                          setSelected(null);
                          setMessage('Seguimiento ficticio actualizado.');
                          return;
                        }
                        void action(async () => {
                          await request({ action: 'lead.update', id: selected.id, ...values });
                          await refresh();
                          setSelected(null);
                          setMessage('Seguimiento actualizado.');
                        });
                      }}
                    >
                      <fieldset disabled={busy} className="form-grid">
                        <label>
                          Estado
                          <select name="status" defaultValue={selected.status}>
                            {[
                              'new',
                              'qualified',
                              'proposal',
                              'pending_booking',
                              'scheduled',
                              'won',
                              'lost',
                              'closed',
                            ].map((status) => (
                              <option key={status} value={status}>
                                {statusLabels[status]}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          Importe de oportunidad (MXN)
                          <input
                            name="amount"
                            inputMode="decimal"
                            pattern="[0-9]{1,9}(\.[0-9]{1,2})?"
                            defaultValue={String(selected.amountCents / 100)}
                            required
                          />
                        </label>
                        <label className="wide">
                          Nota interna
                          <textarea
                            name="note"
                            maxLength={3000}
                            defaultValue={selected.note}
                            rows={3}
                          />
                        </label>
                        <div className="wide">
                          <button className="button primary">Guardar seguimiento</button>
                        </div>
                      </fieldset>
                    </form>
                  </section>
                )}
              </>
            )}
            {view === 'files' && (
              <>
                <section className="panel upload-panel">
                  <div>
                    <span className="round-icon">
                      <Upload aria-hidden="true" />
                    </span>
                    <h2>Todo en su lugar.</h2>
                    <p>
                      Carga tus documentos y extrae sus correos para revisarlos antes de crear una
                      campaña.
                    </p>
                    <span className="muted">
                      CSV, TXT, Excel (.xlsx), Word (.docx) y PDF · Máximo 5 MB
                    </span>
                  </div>
                  <form onSubmit={upload}>
                    <fieldset disabled={busy || demo}>
                      <label>
                        Seleccionar documento
                        <input
                          type="file"
                          name="file"
                          accept=".csv,.txt,.xlsx,.docx,.pdf"
                          required
                        />
                      </label>
                      <button className="button primary">
                        <Upload size={17} aria-hidden="true" />
                        {busy ? 'Cargando…' : 'Guardar archivo'}
                      </button>
                    </fieldset>
                  </form>
                </section>
                <section className="panel">
                  <div className="panel-heading">
                    <div>
                      <h2>Biblioteca de archivos</h2>
                      <p>Descarga privada · Hasta 100 archivos recientes</p>
                    </div>
                  </div>
                  {data.files.length ? (
                    <div className="file-grid">
                      {data.files.map((file) => (
                        <article className="file-card" key={file.id}>
                          <span className="file-type">
                            <FileText aria-hidden="true" />
                            {file.extension.toUpperCase()}
                          </span>
                          <h3>{file.name}</h3>
                          <p>
                            {(file.size / 1024).toFixed(1)} KB · {date(file.createdAt)}
                          </p>
                          <div className="file-actions">
                            <a
                              href={demo ? '#' : `/api/archivos/${file.id}`}
                              className="text-button"
                              onClick={
                                demo
                                  ? (e) => {
                                      e.preventDefault();
                                      downloadDemoFile(file.name);
                                    }
                                  : undefined
                              }
                            >
                              <Download size={16} aria-hidden="true" />
                              Descargar
                            </a>
                            <button
                              className="text-button"
                              disabled={busy}
                              onClick={() => (demo ? navigate('campaigns') : extract(file.id))}
                            >
                              Extraer correos
                            </button>
                          </div>
                        </article>
                      ))}
                    </div>
                  ) : (
                    <Empty>Aún no hay archivos. Carga el primer documento para comenzar.</Empty>
                  )}
                </section>
                <p className="footnote">
                  Los documentos antiguos .xls y .doc deben exportarse a .xlsx o .docx. Los PDF
                  escaneados necesitan reconocimiento de texto (OCR) previo.
                </p>
              </>
            )}
            {view === 'campaigns' &&
              (demo ? (
                demoCampaigns
              ) : (
                <CampaignStudio
                  contacts={ownContacts}
                  campaigns={data.campaigns}
                  providerReady={providerReady}
                  refresh={refresh}
                  seed={emailText}
                />
              ))}
            {view === 'settings' && (
              <div className="settings-grid">
                <section className="panel form-panel">
                  <h2>Tu cuenta</h2>
                  <button className="button secondary" onClick={() => navigate('campaigns')}>
                    Abrir envíos masivos
                  </button>
                  <dl className="definition-list">
                    <div>
                      <dt>Perfil</dt>
                      <dd>{actor.name}</dd>
                    </div>
                    <div>
                      <dt>Correo</dt>
                      <dd>{actor.email || 'Demostración sin cuenta'}</dd>
                    </div>
                    <div>
                      <dt>Rol</dt>
                      <dd>{actor.role === 'admin' ? 'Administrador' : 'Asesor'}</dd>
                    </div>
                    <div>
                      <dt>Alcance</dt>
                      <dd>Leads asignados, archivos y campañas de tu perfil</dd>
                    </div>
                  </dl>
                  <p className="footnote">
                    El administrador gestiona el acceso mediante la lista privada de correos
                    autorizados. No se admite registro público de asesores.
                  </p>
                </section>
                <section className="panel form-panel">
                  <h2>Conexiones</h2>
                  <dl className="definition-list">
                    <div>
                      <dt>Correo comercial</dt>
                      <dd>
                        <Badge status={providerReady ? 'qualified' : 'pending_booking'} />
                        <p>
                          Envío de correo{' '}
                          {providerReady ? 'habilitado' : 'pendiente de configuración'}
                        </p>
                      </dd>
                    </div>
                    <div>
                      <dt>Agendamiento</dt>
                      <dd>
                        Solicitudes pendientes de confirmar. Booking / Calendly aún sin vincular.
                      </dd>
                    </div>
                    <div>
                      <dt>Portal de clientes</dt>
                      <dd>
                        <a
                          className="text-button"
                          href={process.env.NEXT_PUBLIC_WEBSITE_URL || 'http://127.0.0.1:3000'}
                        >
                          Abrir web de Codifika
                        </a>
                      </dd>
                    </div>
                  </dl>
                </section>
              </div>
            )}
          </div>
          <footer className="workspace-footer">
            <span>Codifika Technologies · Espacio comercial</span>
            <button
              className="text-button"
              disabled={busy || demo}
              onClick={() =>
                action(async () => {
                  await refresh();
                  setMessage('Datos actualizados.');
                })
              }
            >
              <RefreshCw size={14} aria-hidden="true" />
              Actualizar datos
            </button>
          </footer>
        </main>
      </div>
    </div>
  );
}
function Metric({
  label,
  value,
  icon: Icon,
  caption,
}: {
  label: string;
  value: string;
  icon: LucideIcon;
  caption: string;
}) {
  return (
    <article className="metric">
      <div>
        <span>{label}</span>
        <span className="metric-icon">
          <Icon size={19} aria-hidden="true" />
        </span>
      </div>
      <MetricValue value={value} />
      <p>{caption}</p>
    </article>
  );
}
function LeadTable({
  leads,
  onSelect,
  showValue = false,
}: {
  leads: Lead[];
  onSelect: (lead: Lead) => void;
  showValue?: boolean;
}) {
  if (!leads.length) return <Empty>Aún no hay oportunidades en esta vista.</Empty>;
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label="Tabla de oportunidades">
      <table>
        <caption className="sr-only">Oportunidades comerciales</caption>
        <thead>
          <tr>
            <th>Contacto</th>
            <th>Empresa / Interés</th>
            <th>Asesor</th>
            <th>Estado</th>
            {showValue && <th>Importe MXN</th>}
            <th>Seguimiento</th>
          </tr>
        </thead>
        <tbody>
          {leads.map((lead) => (
            <tr key={lead.id}>
              <td>
                <strong>{lead.name}</strong>
                <span>{lead.email}</span>
              </td>
              <td>
                <strong>{lead.company || 'Sin empresa'}</strong>
                <span>{lead.solution || date(lead.createdAt)}</span>
              </td>
              <td>{lead.agentName || 'Por asignar'}</td>
              <td>
                <Badge status={lead.status} />
              </td>
              {showValue && <td>{mxn(lead.amountCents)}</td>}
              <td>
                <button className="text-button" onClick={() => onSelect(lead)}>
                  Ver contacto<span className="sr-only"> {lead.name}</span>
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function ActivityChart({ leads, snapshot }: { leads: Lead[]; snapshot: string }) {
  const now = new Date(snapshot);
  const months = Array.from({ length: 6 }, (_, i) => {
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5 + i, 1));
    const value = leads.filter(
      (lead) => lead.createdAt.slice(0, 7) === month.toISOString().slice(0, 7),
    ).length;
    return {
      label: new Intl.DateTimeFormat('es-MX', { month: 'short', timeZone: 'UTC' })
        .format(month)
        .replace('.', ''),
      value,
    };
  });
  const max = Math.max(1, ...months.map((month) => month.value));
  return (
    <section className="panel chart-panel">
      <div className="panel-heading">
        <div>
          <h2>Actividad comercial</h2>
          <p>Leads recibidos · Últimos 6 meses</p>
        </div>
        <span className="chart-tag">Mensual</span>
      </div>
      <div
        className="bar-chart"
        role="img"
        aria-label={months.map((month) => `${month.label}: ${month.value} leads`).join('. ')}
      >
        {months.map((month) => (
          <div className="bar-column" key={month.label}>
            <span className="bar-value">{month.value}</span>
            <div className="bar-track">
              <div style={{ height: `${(month.value / max) * 100}%` }} />
            </div>
            <span className="bar-label">{month.label}</span>
          </div>
        ))}
      </div>
      <p className="chart-footnote">Basado en los registros recientes visibles en esta cuenta.</p>
    </section>
  );
}
function PipelineChart({ leads }: { leads: Lead[] }) {
  const stages = [
    {
      label: 'Nuevos / Agenda',
      color: '#65a4db',
      count: leads.filter((l) => ['new', 'pending_booking', 'scheduled'].includes(l.status)).length,
    },
    {
      label: 'Calificados',
      color: '#8873dd',
      count: leads.filter((l) => l.status === 'qualified').length,
    },
    {
      label: 'Propuestas',
      color: '#e8ac65',
      count: leads.filter((l) => l.status === 'proposal').length,
    },
    { label: 'Ganados', color: '#3b9d89', count: leads.filter((l) => l.status === 'won').length },
    {
      label: 'Cerrados / Perdidos',
      color: '#a4adbd',
      count: leads.filter((l) => ['lost', 'closed'].includes(l.status)).length,
    },
  ];
  let offset = 0;
  const total = stages.reduce((sum, stage) => sum + stage.count, 0);
  return (
    <section className="panel chart-panel">
      <div className="panel-heading">
        <div>
          <h2>Estado de oportunidades</h2>
          <p>Distribución de la cartera visible</p>
        </div>
      </div>
      <div className="pipeline">
        <div className="donut">
          <svg
            viewBox="0 0 120 120"
            role="img"
            aria-label={
              total
                ? stages.map((stage) => `${stage.label}: ${stage.count}`).join('. ')
                : 'Aún no hay oportunidades'
            }
          >
            <circle cx="60" cy="60" r="46" fill="none" stroke="#eaf0f5" strokeWidth="13" />
            {stages.map((stage) => {
              const size = total ? (stage.count / total) * 289.027 : 0;
              const at = offset;
              offset += size;
              return (
                <circle
                  key={stage.label}
                  cx="60"
                  cy="60"
                  r="46"
                  fill="none"
                  stroke={stage.color}
                  strokeWidth="13"
                  strokeDasharray={`${size} ${289.027 - size}`}
                  strokeDashoffset={-at}
                  transform="rotate(-90 60 60)"
                />
              );
            })}
          </svg>
          <div>
            <strong>{total}</strong>
            <span>oportunidades</span>
          </div>
        </div>
        <ul className="chart-legend">
          {stages.map((stage) => (
            <li key={stage.label}>
              <span style={{ background: stage.color }} />
              <span>{stage.label}</span>
              <strong>{stage.count}</strong>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
