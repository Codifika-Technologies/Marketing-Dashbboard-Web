'use client';
import { useEffect, useId, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleAlert,
  CircleCheck,
  Eye,
  FileUp,
  Mail,
  PenLine,
  Plus,
  Save,
  Send,
  Trash2,
  Users,
} from 'lucide-react';
import type { DashboardData } from '@/lib/business';
import {
  parseContactText,
  suggestContact,
  type ContactCandidate,
  type ContactImport,
} from '@/lib/contact-parser.mjs';
import { validEmail } from '@/lib/email';
import {
  emailText,
  emptyEmailMessage,
  textEmailHtml,
  type EmailMessage,
  type InlineImageSummary,
} from '@/lib/email-content';
import { missingPersonalization, personalize, type RecipientProfile } from '@/lib/personalization';
import { campaignStatusLabel } from '@/lib/campaign-status';
import { uploadCampaignFiles, discardUploads } from '@/lib/attachment-upload';
import {
  validateAttachment,
  validateAttachmentSet,
  type AttachmentSummary,
} from '@/lib/attachment-policy';
import CampaignProgress from './CampaignProgress';
import CampaignAttachments, { AttachmentList } from './CampaignAttachments';
import MessageComposer from './MessageComposer';
import EmailPreview from './EmailPreview';
import EmlImport from './EmlImport';
import styles from './CampaignStudio.module.css';

type Contact = ContactCandidate & { id?: string; consentAt?: string | null };
type Review = {
  campaign: { id: string; subject: string; body: string; html?: string; status: string };
  recipients: (RecipientProfile & { id: string })[];
  attachments: AttachmentSummary[];
  inlineImages: InlineImageSummary[];
  revision: string;
  ready: boolean;
  budget?: {
    limit: number;
    used: number;
    remaining: number;
    rate: number;
    reason: string | null;
    retryAt: string | null;
  };
  incomplete: string[];
};
export type StudioSimulation = {
  subject: string;
  body: string;
  count: number;
  attachments: AttachmentSummary[];
};
async function request(input: Record<string, unknown>) {
  const response = await fetch('/api/workspace', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const result = await response.json();
  if (!response.ok)
    throw new Error(result.message || result.error || 'No pudimos completar la operación.');
  return result;
}
function combine(message: EmailMessage, signature: EmailMessage, signaturePdf: File | null) {
  const html =
    (message.html || textEmailHtml(message.body)) +
    (signature.body || signature.html
      ? '<hr><div data-email-section="signature">' +
        (signature.html || textEmailHtml(signature.body)) +
        '</div>'
      : '') +
    (signaturePdf ? textEmailHtml(`Firma adjunta: ${signaturePdf.name}`) : '');
  return { html, body: emailText(html), images: [...message.images, ...signature.images] };
}
const labels = ['Contactos', 'Correo y firma', 'Revisión'];
export default function CampaignStudio({
  contacts: existing,
  campaigns,
  providerReady,
  refresh,
  seed = '',
  defaultSignature = '',
  demo = false,
  onSimulate,
  onControl,
}: {
  contacts: DashboardData['contacts'];
  campaigns: DashboardData['campaigns'];
  providerReady: boolean;
  refresh?: () => Promise<DashboardData>;
  seed?: string;
  defaultSignature?: string;
  demo?: boolean;
  onSimulate?: (value: StudioSimulation) => void;
  onControl?: (id: string, action: 'pause' | 'resume' | 'retry') => void;
}) {
  const [step, setStep] = useState(0),
    [tab, setTab] = useState('paste'),
    [history, setHistory] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const visibleCampaigns = campaigns.filter(
    (campaign) => Boolean(campaign.archivedAt) === showArchived,
  );
  const archivedCount = campaigns.filter((campaign) => campaign.archivedAt).length;
  const [contacts, setContacts] = useState<Contact[]>([]),
    [paste, setPaste] = useState(seed),
    [notice, setNotice] = useState(''),
    [error, setError] = useState('');
  const [busy, setBusy] = useState(false),
    [checking, setChecking] = useState(false);
  const [consent, setConsent] = useState(false),
    [source, setSource] = useState('');
  const [name, setName] = useState(''),
    [subject, setSubject] = useState('');
  const [message, setMessage] = useState(emptyEmailMessage),
    [signature, setSignature] = useState<EmailMessage>(() => ({
      body: defaultSignature,
      html: defaultSignature ? textEmailHtml(defaultSignature) : '',
      images: [],
    }));
  const [files, setFiles] = useState<File[]>([]),
    [signaturePdf, setSignaturePdf] = useState<File | null>(null);
  const [recipientIndex, setRecipientIndex] = useState(0),
    [review, setReview] = useState<Review | null>(null),
    [historical, setHistorical] = useState(false);
  const region = useRef<HTMLDivElement>(null),
    lastSeed = useRef(seed);
  const confirmed = !demo && !!review && review.campaign.status !== 'draft';
  useEffect(() => {
    if (seed !== lastSeed.current) {
      lastSeed.current = seed;
      setPaste(seed);
      setStep(0);
      setHistory(false);
    }
  }, [seed]);
  const content = combine(message, signature, signaturePdf);
  const allFiles = [...files, ...(signaturePdf ? [signaturePdf] : [])];
  const currentContacts = review ? review.recipients : contacts;
  const recipient = currentContacts[Math.min(recipientIndex, currentContacts.length - 1)] || {
    email: '',
    name: '',
    company: '',
  };
  const template = review?.campaign || { subject, body: content.body, html: content.html };
  const incomplete = currentContacts.filter(
    (contact) =>
      missingPersonalization(template.subject + '\n' + template.body, contact).length ||
      personalize(template.subject, contact).length > 160,
  );
  const sendDescriptionId = useId();
  const sendBlocker = !currentContacts.length
    ? 'No hay destinatarios elegibles. Revisa la autorización y las bajas en Contactos.'
    : incomplete.length
      ? `Completa los datos de ${incomplete.length} destinatarios o revisa sus asuntos antes de enviar.`
      : !demo && review?.budget?.reason === 'review'
        ? 'El envío está detenido por rebotes o quejas. Un administrador debe revisarlo.'
        : !demo && review?.budget?.reason === 'configuration'
          ? 'Un administrador debe revisar la configuración del cupo antes de enviar.'
          : !demo && review?.campaign.status !== 'draft'
            ? 'Guarda y revisa el borrador actual antes de confirmar el envío.'
            : !demo && !review?.ready
              ? 'El envío no está disponible para tu cuenta. Revisa el remitente autorizado y la conexión del servicio.'
              : null;
  const canSend = !sendBlocker;
  function update() {
    setReview(null);
    setError('');
  }
  function go(next: number) {
    setStep(next);
    setError('');
    requestAnimationFrame(() => {
      region.current?.focus({ preventScroll: true });
      region.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
  }
  function merge(result: ContactImport) {
    const map = new Map(contacts.map((contact) => [contact.email, contact]));
    let duplicates = result.duplicates;
    for (const contact of result.contacts) {
      if (map.has(contact.email)) {
        duplicates++;
        continue;
      }
      const saved = existing.find((item) => item.email === contact.email);
      map.set(
        contact.email,
        saved
          ? {
              ...contact,
              id: saved.id,
              consentAt: saved.consentAt,
              name: contact.suggestedFields?.includes('name')
                ? saved.name || contact.name
                : contact.name,
              company: contact.suggestedFields?.includes('company')
                ? saved.company || contact.company
                : contact.company,
            }
          : contact,
      );
    }
    if (map.size > 500) throw new Error('Selecciona hasta 500 destinatarios por campaña.');
    setContacts([...map.values()]);
    update();
    setNotice(
      `${result.contacts.length} correos válidos · ${duplicates} duplicados excluidos · ${result.invalid} entradas no válidas. Revisa los datos sugeridos.`,
    );
  }
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function validContacts() {
    if (
      !contacts.length ||
      contacts.length > 500 ||
      contacts.some((contact) => !validEmail(contact.email))
    )
      throw new Error('Añade entre 1 y 500 correos válidos.');
    if (
      new Set(contacts.map((contact) => contact.email.trim().toLowerCase())).size !==
      contacts.length
    )
      throw new Error(
        'Hay correos duplicados después de la edición. Corrige o elimina la fila repetida.',
      );
  }
  async function save() {
    validContacts();
    if (
      name.trim().length < 3 ||
      subject.trim().length < 3 ||
      /[\r\n]/.test(subject) ||
      content.body.trim().length < 20 ||
      content.body.length > 20000
    )
      throw new Error('Completa el nombre interno, asunto y un mensaje de 20 a 20,000 caracteres.');
    validateAttachmentSet([...allFiles, ...content.images.map((image) => image.file)]);
    if (consent && source.trim().length < 10)
      throw new Error('Describe el origen de la autorización (mínimo 10 caracteres).');
    if (demo) {
      setNotice('Revisión de demostración. Los contactos y archivos permanecen en este navegador.');
      go(2);
      return;
    }
    await request({
      action: 'contacts.import',
      contacts: contacts.map(({ email, name, company }) => ({ email, name, company })),
      consent,
      source,
    });
    const data = await refresh!();
    const contactIds = data.contacts
      .filter((item) => contacts.some((contact) => contact.email === item.email))
      .map((contact) => contact.id);
    const uploaded = await uploadCampaignFiles([
      ...allFiles,
      ...content.images.map((image) => image.file),
    ]);
    let created: { id: string };
    try {
      created = await request({
        action: 'campaign.create',
        contactIds,
        name,
        subject,
        body: content.body,
        html: content.html,
        attachmentIds: uploaded.slice(0, allFiles.length).map((file) => file.id),
        inlineImages: content.images.map((image, index) => ({
          cid: image.cid,
          id: uploaded[allFiles.length + index].id,
        })),
      });
    } catch (error) {
      await discardUploads(uploaded);
      throw error;
    }
    setHistorical(false);
    setReview(await request({ action: 'campaign.preview', id: created.id, contactIds }));
    await refresh!();
    setNotice('Borrador guardado. La revisión excluye contactos sin autorización y bajas.');
    setRecipientIndex(0);
    go(2);
  }
  const preview = (
    <div className={styles.previewCard} aria-label="Correo personalizado">
      <div className={styles.previewHeading}>
        <Mail size={18} aria-hidden="true" />
        <strong>Vista previa por destinatario</strong>
        <span>Correo</span>
      </div>
      <label>
        Ver como destinatario
        <select
          aria-label="Ver como destinatario"
          value={Math.min(recipientIndex, Math.max(0, currentContacts.length - 1))}
          onChange={(event) => setRecipientIndex(Number(event.target.value))}
          disabled={!currentContacts.length}
        >
          {currentContacts.length ? (
            currentContacts.map((contact, index) => (
              <option key={contact.email} value={index}>
                {contact.name || contact.email} · {contact.company || 'Sin empresa'}
              </option>
            ))
          ) : (
            <option value={0}>Añade contactos para personalizar</option>
          )}
        </select>
      </label>
      <div className={styles.envelope}>
        <small>Para: {recipient.email || '—'}</small>
        <h3>{personalize(template.subject, recipient) || 'Asunto del correo'}</h3>
      </div>
      <EmailPreview
        html={personalize(template.html || textEmailHtml(template.body), recipient, true)}
        images={review ? review.inlineImages : content.images}
      />
      <AttachmentList
        files={
          review
            ? review.attachments
            : allFiles.map((file, index) => ({
                id: String(index),
                name: file.name,
                mime: file.type,
                size: file.size,
              }))
        }
      />
      <p className={styles.hint}>Cada envío utiliza un enlace individual de baja.</p>
    </div>
  );
  return (
    <div className={styles.studio}>
      <div className={styles.topline}>
        <div>
          <span className={styles.eyebrow}>TU PRÓXIMA CONVERSACIÓN EMPIEZA AQUÍ</span>
          <h2>Prepara una campaña</h2>
          <p>Contactos revisados, un correo a tu medida y una vista previa para cada persona.</p>
        </div>
        <button
          type="button"
          className="button secondary"
          onClick={() => {
            if (history && historical) {
              setReview(null);
              setHistorical(false);
              setStep(0);
            }
            setHistory(!history);
          }}
        >
          {history
            ? 'Volver al editor'
            : `Campañas guardadas (${campaigns.length - archivedCount})`}
        </button>
      </div>
      {demo ? (
        <p className={styles.provider}>Demostración con datos ficticios. Ningún correo se envía.</p>
      ) : (
        !providerReady && (
          <p className={styles.provider}>
            <strong>Envíos pendientes de conexión.</strong> Puedes preparar contactos y guardar
            borradores; el envío de correo todavía no está habilitado para tu cuenta.
          </p>
        )
      )}
      {notice && (
        <p className={styles.notice} role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {history ? (
        <>
          <section className={styles.card}>
            <h2>Borradores y campañas</h2>
            {!demo && (
              <>
                <div
                  className="campaign-history-filters"
                  role="group"
                  aria-label="Mostrar campañas"
                >
                  <button
                    type="button"
                    className="button secondary"
                    aria-pressed={!showArchived}
                    onClick={() => setShowArchived(false)}
                  >
                    Sin archivar ({campaigns.length - archivedCount})
                  </button>
                  <button
                    type="button"
                    className="button secondary"
                    aria-pressed={showArchived}
                    onClick={() => setShowArchived(true)}
                  >
                    Archivadas ({archivedCount})
                  </button>
                </div>
                <p>
                  Archiva las campañas para quitarlas de esta vista o elimina los borradores que ya
                  no necesites.
                </p>
              </>
            )}
            {visibleCampaigns.length ? (
              <ul className={styles.history}>
                {visibleCampaigns.map((campaign) => (
                  <li key={campaign.id}>
                    <div>
                      <strong>{campaign.name}</strong>
                      <p>
                        {campaign.subject} · {campaignStatusLabel(campaign.status)}
                      </p>
                    </div>
                    {!demo && (
                      <button
                        type="button"
                        className="button secondary"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            setReview(
                              await request({
                                action: 'campaign.preview',
                                id: campaign.id,
                              }),
                            );
                            setHistorical(true);
                            setHistory(false);
                            setRecipientIndex(0);
                            go(2);
                          })
                        }
                      >
                        {campaign.status === 'draft' ? 'Revisar borrador' : 'Revisar campaña'}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p>
                {showArchived
                  ? 'No tienes campañas archivadas.'
                  : 'Todavía no has guardado una campaña sin archivar.'}
              </p>
            )}
          </section>
          <CampaignProgress
            campaigns={visibleCampaigns}
            archived={showArchived}
            demo={demo}
            busy={busy}
            canResume={providerReady}
            onManage={
              demo
                ? undefined
                : async (id, control) => {
                    let succeeded = false;
                    await run(async () => {
                      await request({ action: 'campaign.manage', id, control, confirmed: true });
                      await refresh!();
                      if (review?.campaign.id === id) {
                        setReview(null);
                        setHistorical(false);
                        setStep(0);
                      }
                      setNotice(
                        control === 'deleteDraft'
                          ? 'Borrador eliminado. Tus contactos y archivos se conservan.'
                          : control === 'archive'
                            ? 'Campaña archivada. Puedes restaurarla desde Archivadas.'
                            : 'Campaña restaurada. No se han reanudado ni repetido envíos.',
                      );
                      succeeded = true;
                    });
                    return succeeded;
                  }
            }
            onControl={
              demo
                ? onControl
                : (id, control) => {
                    if (control === 'retry') return;
                    void run(async () => {
                      const result = await request({ action: 'campaign.control', id, control });
                      await refresh!();
                      setNotice(
                        control === 'pause'
                          ? 'Campaña pausada. El correo que ya está en tránsito puede completarse.'
                          : result.status === 'completed'
                            ? 'Campaña completada; no quedan destinatarios pendientes.'
                            : 'Campaña de nuevo en cola. Solo se procesarán los destinatarios pendientes.',
                      );
                    });
                  }
            }
          />
        </>
      ) : (
        <>
          <ol className={styles.steps} aria-label="Preparación de campaña">
            {labels.map((label, index) => (
              <li key={label} aria-current={step === index ? 'step' : undefined}>
                <button
                  type="button"
                  disabled={busy || checking || index > step || (historical && index < 2)}
                  onClick={() => {
                    if (index < 2) update();
                    go(index);
                  }}
                >
                  <span>
                    {step > index ? <Check size={17} aria-hidden="true" /> : `0${index + 1}`}
                  </span>
                  <div>
                    {label}
                    <small>
                      {
                        [
                          'Carga y revisa tu lista',
                          'Diseña y personaliza',
                          'Comprueba cada correo',
                        ][index]
                      }
                    </small>
                  </div>
                </button>
              </li>
            ))}
          </ol>
          <div ref={region} tabIndex={-1} className={styles.region}>
            <fieldset disabled={busy || checking}>
              {step < 2 && (
                <details className={styles.eml}>
                  <summary>Usar un correo .eml existente</summary>
                  <EmlImport
                    disabled={busy || checking}
                    onBusyChange={setChecking}
                    onImport={(imported) => {
                      update();
                      setMessage(imported.message);
                      setFiles(imported.attachments);
                      setSignature(emptyEmailMessage());
                      setSignaturePdf(null);
                      setSubject(imported.subject);
                      setName(imported.subject.slice(0, 100));
                      if (imported.recipients.length) {
                        setContacts(
                          imported.recipients.map((email) => ({
                            ...suggestContact(email),
                            ...existing.find((item) => item.email === email),
                          })),
                        );
                        go(0);
                        setConsent(false);
                        setSource('');
                        setNotice(
                          'Correo recuperado. La lista se reemplazó por sus destinatarios; revisa sus datos y autorización en Contactos.',
                        );
                      }
                    }}
                  />
                </details>
              )}
              {step === 0 && (
                <section className={styles.card}>
                  <div className={styles.sectionHeading}>
                    <div>
                      <h2>¿A quién quieres escribir?</h2>
                      <p>Combina fuentes y revisa los datos antes de continuar.</p>
                    </div>
                    <span className={styles.count}>
                      <Users size={17} aria-hidden="true" /> {contacts.length} / 500
                    </span>
                  </div>
                  <div className={styles.tabs} aria-label="Origen de contactos">
                    {[
                      ['paste', 'Pegar correos'],
                      ['file', 'Importar documento'],
                      ['saved', 'Mis contactos'],
                    ].map(([id, label]) => (
                      <button
                        type="button"
                        key={id}
                        aria-pressed={tab === id}
                        onClick={() => setTab(id)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {tab === 'paste' && (
                    <div className={styles.source}>
                      <label>
                        Correos a importar
                        <textarea
                          value={paste}
                          rows={3}
                          maxLength={180000}
                          placeholder="ana@empresa.com, juan@otraempresa.com; maria@empresa.com"
                          onChange={(event) => setPaste(event.target.value)}
                        />
                      </label>
                      <div className={styles.sourceFooter}>
                        <p>Separa con coma, punto y coma o salto de línea.</p>
                        <button
                          type="button"
                          className="button secondary"
                          onClick={() => {
                            try {
                              merge(parseContactText(paste, false));
                            } catch (error) {
                              setError((error as Error).message);
                            }
                          }}
                        >
                          <Plus size={16} aria-hidden="true" /> Añadir a la lista
                        </button>
                      </div>
                    </div>
                  )}
                  {tab === 'file' && (
                    <div className={styles.source}>
                      <FileUp size={25} aria-hidden="true" />
                      <label>
                        Importar contactos desde un documento
                        <input
                          type="file"
                          accept={demo ? '.csv,.txt' : '.csv,.txt,.xlsx,.docx,.pdf'}
                          onChange={async (event) => {
                            const file = event.currentTarget.files?.[0];
                            event.currentTarget.value = '';
                            if (!file) return;
                            void run(async () => {
                              if (file.size > (demo ? 100000 : 5 * 1024 * 1024))
                                throw new Error('El archivo supera el límite permitido.');
                              if (demo) {
                                if (!/\.(csv|txt)$/i.test(file.name))
                                  throw new Error('La demostración admite CSV y TXT.');
                                merge(parseContactText(await file.text()));
                              } else {
                                const form = new FormData();
                                form.append('file', file);
                                const response = await fetch('/api/archivos', {
                                  method: 'POST',
                                  body: form,
                                });
                                const result = await response.json();
                                if (!response.ok)
                                  throw new Error(
                                    result.message ||
                                      result.error ||
                                      'No pudimos cargar el documento.',
                                  );
                                merge(await request({ action: 'file.extract', id: result.id }));
                                await refresh!();
                              }
                            });
                          }}
                        />
                      </label>
                      <p>
                        {demo
                          ? 'CSV/TXT hasta 100 KB en esta demostración.'
                          : 'CSV, TXT, XLSX, DOCX o PDF con texto seleccionable. Hasta 5 MB.'}{' '}
                        Las columnas correo, nombre y empresa se reconocen en CSV/Excel. En texto
                        sin columnas se sugieren desde el correo.
                      </p>
                    </div>
                  )}
                  {tab === 'saved' && (
                    <div className={styles.saved}>
                      <p>Solo aparecen los contactos de tu perfil.</p>
                      {existing.length ? (
                        existing.map((contact) => (
                          <label className="check-label" key={contact.id}>
                            <input
                              type="checkbox"
                              checked={contacts.some((item) => item.email === contact.email)}
                              onChange={(event) => {
                                update();
                                if (event.target.checked) {
                                  if (contacts.length >= 500) {
                                    setError('Máximo 500 destinatarios.');
                                    return;
                                  }
                                  setContacts([...contacts, { ...contact, suggested: false }]);
                                } else
                                  setContacts(
                                    contacts.filter((item) => item.email !== contact.email),
                                  );
                              }}
                            />
                            {contact.email}
                            <small>
                              {contact.consentAt ? 'Autorizado' : 'Pendiente de autorización'}
                            </small>
                          </label>
                        ))
                      ) : (
                        <p>Aún no tienes contactos guardados.</p>
                      )}
                    </div>
                  )}
                  {demo && (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() =>
                        merge(
                          parseContactText(
                            'correo,nombre,empresa\nana@example.test,Ana,Empresa de ejemplo\njuan@example.test,Juan,Compañía de ejemplo\nana@example.test,Ana,Empresa de ejemplo',
                          ),
                        )
                      }
                    >
                      Usar contactos de ejemplo
                    </button>
                  )}
                  <div className={styles.sectionHeading}>
                    <h3>Revisa y completa tu lista</h3>
                    {contacts.length > 0 && (
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => {
                          setContacts([]);
                          update();
                        }}
                      >
                        Vaciar lista
                      </button>
                    )}
                  </div>
                  {contacts.length ? (
                    <div
                      className={styles.table}
                      role="region"
                      aria-label="Contactos editables"
                      tabIndex={0}
                    >
                      <table>
                        <caption className="sr-only">
                          Datos que se utilizarán para personalizar cada correo
                        </caption>
                        <thead>
                          <tr>
                            <th>Correo</th>
                            <th>Nombre de cliente</th>
                            <th>Empresa</th>
                            <th>Revisión</th>
                            <th>
                              <span className="sr-only">Acciones</span>
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {contacts.map((contact, index) => (
                            <tr key={index}>
                              {(['email', 'name', 'company'] as const).map((key) => (
                                <td key={key}>
                                  <input
                                    aria-label={`${key === 'email' ? 'Correo' : key === 'name' ? 'Nombre' : 'Empresa'} del contacto ${index + 1}`}
                                    type={key === 'email' ? 'email' : 'text'}
                                    maxLength={key === 'email' ? 254 : key === 'name' ? 100 : 120}
                                    value={contact[key]}
                                    onChange={(event) => {
                                      update();
                                      setContacts(
                                        contacts.map((item, current) =>
                                          current === index
                                            ? {
                                                ...item,
                                                [key]:
                                                  key === 'email'
                                                    ? event.target.value.trim().toLowerCase()
                                                    : event.target.value,
                                                suggested: true,
                                              }
                                            : item,
                                        ),
                                      );
                                    }}
                                  />
                                </td>
                              ))}
                              <td>
                                <button
                                  type="button"
                                  className={styles.reviewMark}
                                  onClick={() =>
                                    setContacts(
                                      contacts.map((item, current) =>
                                        current === index
                                          ? { ...item, suggested: !item.suggested }
                                          : item,
                                      ),
                                    )
                                  }
                                >
                                  {contact.suggested ? 'Revisar sugerencia' : '✓ Revisado'}
                                </button>
                              </td>
                              <td>
                                <button
                                  type="button"
                                  className="icon-button"
                                  aria-label={`Eliminar contacto ${index + 1}`}
                                  onClick={() => {
                                    setContacts(contacts.filter((_, current) => current !== index));
                                    update();
                                  }}
                                >
                                  <Trash2 size={17} aria-hidden="true" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className={styles.empty}>
                      <Users size={28} aria-hidden="true" />
                      <p>Añade correos o importa tu documento para empezar.</p>
                    </div>
                  )}
                  <p className={styles.hint}>
                    Las sugerencias no verifican la identidad ni la empresa. Los correos genéricos y
                    proveedores personales pueden dejar campos vacíos; complétalos aquí.
                  </p>
                  <div className={styles.authorization}>
                    <label className="check-label">
                      <input
                        type="checkbox"
                        checked={consent}
                        onChange={(event) => {
                          setConsent(event.target.checked);
                          update();
                        }}
                      />
                      Estos contactos autorizaron recibir comunicaciones comerciales.
                    </label>
                    <label>
                      Origen de la autorización
                      <textarea
                        rows={2}
                        maxLength={500}
                        value={source}
                        onChange={(event) => {
                          setSource(event.target.value);
                          update();
                        }}
                        placeholder="Formulario o evento y fecha de aceptación"
                      />
                    </label>
                    <p>
                      Se conserva la autorización ya registrada. Los contactos nuevos sin
                      autorización podrán guardarse y quedarán excluidos del envío.
                    </p>
                  </div>
                  <div className={styles.footer}>
                    <span>{contacts.length} destinatarios en tu lista</span>
                    <button
                      type="button"
                      className="button primary"
                      disabled={!contacts.length}
                      onClick={() => {
                        try {
                          validContacts();
                          update();
                          go(1);
                        } catch (error) {
                          setError((error as Error).message);
                        }
                      }}
                    >
                      Continuar al correo <ArrowRight size={17} aria-hidden="true" />
                    </button>
                  </div>
                </section>
              )}
              {step === 1 && (
                <>
                  <div className={styles.designGrid}>
                    <section className={styles.card}>
                      <div className={styles.sectionHeading}>
                        <div>
                          <h2>Diseña tu correo</h2>
                          <p>Inserta imágenes y variables en el lugar que prefieras.</p>
                        </div>
                        <PenLine size={22} aria-hidden="true" />
                      </div>
                      <div className={styles.fields}>
                        <label>
                          Nombre interno
                          <input
                            name="name"
                            value={name}
                            maxLength={100}
                            placeholder="Presentación de soluciones"
                            onChange={(event) => {
                              setName(event.target.value);
                              update();
                            }}
                          />
                        </label>
                        <label>
                          Asunto del correo
                          <input
                            name="subject"
                            value={subject}
                            maxLength={160}
                            placeholder="Una propuesta para {{empresa}}"
                            onChange={(event) => {
                              setSubject(event.target.value);
                              update();
                            }}
                          />
                        </label>
                      </div>
                      <MessageComposer
                        disabled={busy || checking}
                        value={message}
                        onChange={(value) => {
                          setMessage(value);
                          update();
                        }}
                        variables
                        documentNames={files.map((file) => file.name)}
                        attachments={[...allFiles, ...signature.images.map((image) => image.file)]}
                        onBusyChange={setChecking}
                      />
                      <details className={styles.attachments} open>
                        <summary>Archivos adjuntos</summary>
                        <CampaignAttachments
                          files={files}
                          onChange={(value) => {
                            setFiles(value);
                            update();
                          }}
                          onBusyChange={setChecking}
                          otherFiles={[
                            ...content.images.map((image) => image.file),
                            ...(signaturePdf ? [signaturePdf] : []),
                          ]}
                        />
                      </details>
                      <div className={styles.signature}>
                        <h3>Tu firma</h3>
                        <p>
                          Escribe tus datos o inserta una imagen. También puedes adjuntar la firma
                          en PDF.
                        </p>
                        <MessageComposer
                          disabled={busy || checking}
                          label="Firma"
                          section="signature"
                          required={false}
                          variables
                          value={signature}
                          onChange={(value) => {
                            setSignature(value);
                            update();
                          }}
                          attachments={[...allFiles, ...message.images.map((image) => image.file)]}
                          onBusyChange={setChecking}
                        />
                        <label>
                          Firma en PDF
                          <input
                            type="file"
                            accept=".pdf"
                            onChange={async (event) => {
                              const file = event.currentTarget.files?.[0];
                              event.currentTarget.value = '';
                              if (!file) return;
                              void run(async () => {
                                validateAttachmentSet([
                                  ...files,
                                  ...content.images.map((image) => image.file),
                                  file,
                                ]);
                                const info = validateAttachment(
                                  file.name,
                                  new Uint8Array(await file.arrayBuffer()),
                                  file.type,
                                );
                                if (info.mime !== 'application/pdf')
                                  throw new Error('Selecciona una firma en PDF.');
                                setSignaturePdf(file);
                                update();
                              });
                            }}
                          />
                        </label>
                        {signaturePdf && (
                          <div className={styles.sourceFooter}>
                            <span>{signaturePdf.name} · se enviará adjunto</span>
                            <button
                              type="button"
                              className="text-button"
                              onClick={() => {
                                setSignaturePdf(null);
                                update();
                              }}
                            >
                              Quitar firma PDF
                            </button>
                          </div>
                        )}
                      </div>
                    </section>
                    {preview}
                  </div>
                  <div className={styles.footer}>
                    <button type="button" className="button secondary" onClick={() => go(0)}>
                      <ArrowLeft size={17} aria-hidden="true" /> Volver a contactos
                    </button>
                    <button type="button" className="button primary" onClick={() => void run(save)}>
                      <Save size={17} aria-hidden="true" />
                      {demo ? 'Revisar campaña' : 'Guardar y revisar borrador'}
                    </button>
                  </div>
                </>
              )}
              {step === 2 && (
                <>
                  <div className={styles.designGrid}>
                    <section className={`${styles.card} ${styles.reviewCard}`}>
                      <span className={styles.eyebrow}>ÚLTIMA REVISIÓN</span>
                      <h2>{confirmed ? 'Revisión de la campaña' : 'Revisa y confirma el envío'}</h2>
                      <p>
                        {confirmed
                          ? 'Estos son los destinatarios y datos guardados al confirmar la campaña.'
                          : 'Cada persona recibirá su propio correo. Revisa el mensaje antes de confirmar.'}
                      </p>
                      {!demo && !confirmed && review?.budget && (
                        <div className={styles.reviewBudget}>
                          <div>
                            <span>Tu cupo disponible</span>
                            <strong>
                              {review.budget.remaining} <small>de {review.budget.limit}</small>
                            </strong>
                          </div>
                          <details>
                            <summary>Cómo funciona el cupo</summary>
                            <p>
                              Has usado {review.budget.used} destinatarios en las últimas 24 horas.
                              El ritmo compartido es de {review.budget.rate} por segundo. Si se
                              agota un cupo, la campaña espera hasta que se libere capacidad.
                            </p>
                          </details>
                        </div>
                      )}
                      <div className={styles.metrics}>
                        <div>
                          <strong>{currentContacts.length}</strong>
                          <span>
                            {confirmed ? 'Destinatarios confirmados' : 'Destinatarios elegibles'}
                          </span>
                        </div>
                        <div>
                          <strong>{incomplete.length}</strong>
                          <span>
                            {confirmed ? 'Datos guardados incompletos' : 'Con datos por completar'}
                          </span>
                        </div>
                      </div>
                      <div className={styles.recipientHeading}>
                        <h3>Destinatarios</h3>
                        <p>Selecciona una persona para ver su correo.</p>
                      </div>
                      <ul className={styles.recipients}>
                        {currentContacts.map((contact, index) => (
                          <li key={contact.email}>
                            <button
                              type="button"
                              aria-label={`Ver correo de ${contact.name || contact.email}`}
                              aria-pressed={recipientIndex === index}
                              onClick={() => setRecipientIndex(index)}
                            >
                              <strong>
                                {contact.name || 'Sin nombre'}{' '}
                                <small>{contact.company || 'Sin empresa'}</small>
                              </strong>
                              <span>{contact.email}</span>
                              <Eye size={16} aria-hidden="true" />
                            </button>
                          </li>
                        ))}
                      </ul>
                      {!currentContacts.length && (
                        <p>
                          {confirmed
                            ? 'No hay destinatarios guardados para esta campaña.'
                            : 'No hay contactos autorizados y sin baja en esta selección. El borrador está guardado.'}
                        </p>
                      )}
                      {confirmed ? (
                        <p className={styles.hint}>
                          Estado: {campaignStatusLabel(review?.campaign.status || '')}. Consulta el
                          progreso y los controles en Campañas guardadas.
                        </p>
                      ) : (
                        <div className={styles.sendConfirmation}>
                          {sendBlocker && (
                            <p id={sendDescriptionId} className={styles.sendBlocker} role="status">
                              <CircleAlert size={18} aria-hidden="true" />
                              <span>{sendBlocker}</span>
                            </p>
                          )}
                          {!demo && !sendBlocker && (
                            <p id={sendDescriptionId} className={styles.sendSummary}>
                              <CircleCheck size={20} aria-hidden="true" />
                              <span>
                                Al publicar se enviará un correo individual a{' '}
                                <strong>
                                  {currentContacts.length === 1
                                    ? '1 destinatario revisado'
                                    : `los ${currentContacts.length} destinatarios revisados`}
                                </strong>
                                .
                              </span>
                            </p>
                          )}
                          <button
                            type="button"
                            className={`button primary ${styles.sendButton}`}
                            disabled={!canSend || busy}
                            aria-describedby={!demo || sendBlocker ? sendDescriptionId : undefined}
                            aria-busy={busy}
                            onClick={() =>
                              void run(async () => {
                                if (demo) {
                                  onSimulate?.({
                                    subject,
                                    body: content.body,
                                    count: contacts.length,
                                    attachments: [
                                      ...allFiles,
                                      ...content.images.map((image) => image.file),
                                    ].map((file, index) => ({
                                      id: `demo-${index}`,
                                      name: file.name,
                                      size: file.size,
                                      mime: file.type,
                                    })),
                                  });
                                  setHistory(true);
                                  setNotice(
                                    'La simulación está en marcha. Ningún correo fue enviado.',
                                  );
                                } else {
                                  await request({
                                    action: 'campaign.queue',
                                    id: review!.campaign.id,
                                    contactIds: review!.recipients.map((contact) => contact.id),
                                    revision: review!.revision,
                                    publish: true,
                                    recipientCount: review!.recipients.length,
                                  });
                                  await refresh!();
                                  setReview(null);
                                  setHistory(true);
                                  setNotice('Campaña publicada y puesta en cola.');
                                }
                              })
                            }
                          >
                            <Send size={18} aria-hidden="true" />
                            {demo
                              ? `Simular envío de ${currentContacts.length} ${currentContacts.length === 1 ? 'correo' : 'correos'}`
                              : busy
                                ? 'Publicando campaña…'
                                : 'Publicar y enviar campaña'}
                          </button>
                          {!demo && !sendBlocker && (
                            <p className={styles.sendNote}>
                              Podrás seguir el avance en Campañas guardadas.
                            </p>
                          )}
                        </div>
                      )}
                    </section>
                    {preview}
                  </div>
                  {historical ? (
                    <div className={styles.footer}>
                      <button
                        type="button"
                        className="button secondary"
                        onClick={() => {
                          setReview(null);
                          setHistory(true);
                        }}
                      >
                        Volver a campañas guardadas
                      </button>
                    </div>
                  ) : (
                    <div className={styles.footer}>
                      <button
                        type="button"
                        className="button secondary"
                        onClick={() => {
                          update();
                          go(0);
                        }}
                      >
                        Editar contactos
                      </button>
                      <button
                        type="button"
                        className="button secondary"
                        onClick={() => {
                          update();
                          go(1);
                        }}
                      >
                        Editar correo y firma
                      </button>
                    </div>
                  )}
                </>
              )}
            </fieldset>
          </div>
        </>
      )}
      {busy && (
        <p className={styles.notice} role="status">
          Procesando, un momento…
        </p>
      )}
    </div>
  );
}
