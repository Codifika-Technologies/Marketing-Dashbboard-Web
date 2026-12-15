'use client';
import { useEffect, useRef, useState } from 'react';
import { Archive, ArchiveRestore, Mail, Pause, Play, RotateCcw, Trash2 } from 'lucide-react';
import type { CampaignManagementAction } from '@/lib/campaign-management';
import type { DashboardData } from '@/lib/business';
import { campaignStatusLabel } from '@/lib/campaign-status';
import { AttachmentList } from './CampaignAttachments';
export type CampaignRecord = DashboardData['campaigns'][number];
export default function CampaignProgress({
  campaigns,
  demo = false,
  onControl,
  busy = false,
  canResume = true,
  onManage,
  archived = false,
}: {
  campaigns: CampaignRecord[];
  demo?: boolean;
  onControl?: (id: string, action: 'pause' | 'resume' | 'retry') => void;
  busy?: boolean;
  canResume?: boolean;
  onManage?: (id: string, action: CampaignManagementAction) => Promise<boolean>;
  archived?: boolean;
}) {
  const [confirmation, setConfirmation] = useState<{
    id: string;
    action: CampaignManagementAction;
  } | null>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const initiator = useRef<HTMLButtonElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (confirmation) confirmButton.current?.focus();
  }, [confirmation]);
  const visible = campaigns;
  return (
    <section
      className="panel campaign-monitor"
      aria-label={demo ? 'Progreso simulado de campañas' : 'Progreso de campañas'}
      aria-busy={busy}
    >
      <div className="panel-heading">
        <div>
          <h2 ref={heading} tabIndex={-1}>
            {demo
              ? 'Así avanzan las campañas'
              : archived
                ? 'Campañas archivadas'
                : 'Progreso de campañas'}
          </h2>
          <p>
            {demo
              ? 'Resultados ficticios · Ningún correo sale de esta demostración.'
              : 'Actualización cada 4 segundos mientras esta vista está activa. Aceptado no confirma entrega.'}
          </p>
        </div>
      </div>
      <div className="campaign-progress-list">
        {visible.length ? (
          visible.map((c) => {
            const processed = c.accepted + c.failed + c.uncertain + c.suppressed;
            const percent = c.total ? Math.min(100, Math.round((processed / c.total) * 100)) : 0;
            return (
              <article className="campaign-progress-card" key={c.id} data-campaign={c.id}>
                <div className="campaign-progress-title">
                  <span className="round-icon">
                    <Mail size={20} aria-hidden="true" />
                  </span>
                  <div>
                    <h3>{c.name}</h3>
                    <p>
                      {c.ownerName}
                      {demo ? ' · Simulación' : ''}
                    </p>
                  </div>
                  <span className={`badge status-${c.status}`}>
                    {campaignStatusLabel(c.status)}
                  </span>
                </div>
                <div className="campaign-progress-value">
                  <span>
                    {processed} de {c.total} procesados
                  </span>
                  <strong>{percent}%</strong>
                </div>
                <progress
                  value={processed}
                  max={c.total || 1}
                  aria-label={`Progreso de ${c.name}`}
                />
                <AttachmentList files={c.attachments} />
                <dl className="campaign-counts">
                  <div>
                    <dt>En espera</dt>
                    <dd>{c.pending + c.processing}</dd>
                  </div>
                  <div>
                    <dt>{demo ? 'Aceptados (demo)' : 'Aceptados'}</dt>
                    <dd>{c.accepted}</dd>
                  </div>
                  <div>
                    <dt>Incidencias</dt>
                    <dd>{c.failed + c.uncertain}</dd>
                  </div>
                  <div>
                    <dt>Excluidos</dt>
                    <dd>{c.suppressed}</dd>
                  </div>
                </dl>
                {!demo && (
                  <>
                    <dl className="campaign-counts">
                      <div>
                        <dt>Entregas notificadas</dt>
                        <dd>{c.delivered}</dd>
                      </div>
                      <div>
                        <dt>Rebotes permanentes</dt>
                        <dd>{c.bounced}</dd>
                      </div>
                      <div>
                        <dt>Quejas</dt>
                        <dd>{c.complained}</dd>
                      </div>
                    </dl>
                    <p>
                      Los eventos se actualizan cuando SES los notifica. La cola espera al alcanzar
                      un cupo.
                    </p>
                    {c.status === 'paused' && (
                      <p>
                        Los pendientes están pausados. Un correo que ya está en tránsito puede
                        completarse.
                      </p>
                    )}
                    {c.status === 'needs_review' && (
                      <p>
                        Esta campaña necesita revisión. Los correos aceptados o de resultado
                        incierto no se reenvían automáticamente.
                      </p>
                    )}
                  </>
                )}
                {(onControl || onManage) && (
                  <div className="campaign-controls">
                    {onControl && !c.archivedAt && ['sending', 'queued'].includes(c.status) && (
                      <button
                        type="button"
                        className="text-button"
                        disabled={busy}
                        onClick={() => onControl(c.id, 'pause')}
                      >
                        <Pause size={15} aria-hidden="true" />
                        Pausar<span className="sr-only"> {c.name}</span>
                      </button>
                    )}
                    {onControl && !c.archivedAt && c.status === 'paused' && (
                      <button
                        type="button"
                        className="text-button"
                        disabled={
                          busy ||
                          (!demo &&
                            (!canResume || c.processing > 0 || c.failed > 0 || c.uncertain > 0))
                        }
                        onClick={() => onControl(c.id, 'resume')}
                      >
                        <Play size={15} aria-hidden="true" />
                        Continuar<span className="sr-only"> {c.name}</span>
                      </button>
                    )}
                    {onControl && demo && c.failed > 0 && (
                      <button
                        type="button"
                        className="text-button"
                        disabled={busy}
                        onClick={() => onControl(c.id, 'retry')}
                      >
                        <RotateCcw size={15} aria-hidden="true" />
                        Reintentar incidencia (demo)<span className="sr-only"> {c.name}</span>
                      </button>
                    )}
                    {!demo && onManage && (
                      <button
                        type="button"
                        className={`text-button ${c.status === 'draft' ? 'campaign-delete' : ''}`}
                        disabled={
                          busy ||
                          (!c.archivedAt &&
                            c.status !== 'draft' &&
                            (!['completed', 'paused', 'needs_review'].includes(c.status) ||
                              c.processing > 0))
                        }
                        onClick={(event) => {
                          initiator.current = event.currentTarget;
                          setConfirmation({
                            id: c.id,
                            action: c.archivedAt
                              ? 'restore'
                              : c.status === 'draft'
                                ? 'deleteDraft'
                                : 'archive',
                          });
                        }}
                      >
                        {c.archivedAt ? (
                          <ArchiveRestore size={16} aria-hidden="true" />
                        ) : c.status === 'draft' ? (
                          <Trash2 size={16} aria-hidden="true" />
                        ) : (
                          <Archive size={16} aria-hidden="true" />
                        )}
                        {c.archivedAt
                          ? 'Restaurar campaña'
                          : c.status === 'draft'
                            ? 'Eliminar borrador'
                            : 'Archivar campaña'}
                        <span className="sr-only"> {c.name}</span>
                      </button>
                    )}
                  </div>
                )}
                {!demo &&
                  onManage &&
                  !c.archivedAt &&
                  (['sending', 'queued'].includes(c.status) || c.processing > 0) && (
                    <p className="campaign-management-hint">
                      Para archivarla, pausa el envío y espera a que terminen los correos en
                      tránsito.
                    </p>
                  )}
                {!demo && onManage && confirmation?.id === c.id && (
                  <div
                    className="campaign-management-confirmation"
                    role="group"
                    aria-labelledby={`campaign-manage-${c.id}`}
                  >
                    <h4 id={`campaign-manage-${c.id}`}>
                      {confirmation.action === 'deleteDraft'
                        ? '¿Eliminar este borrador?'
                        : confirmation.action === 'archive'
                          ? '¿Archivar esta campaña?'
                          : '¿Restaurar esta campaña?'}
                    </h4>
                    <p>
                      {confirmation.action === 'deleteDraft'
                        ? 'El borrador dejará de estar disponible. Esta acción no se puede deshacer; tus contactos y archivos se conservan.'
                        : confirmation.action === 'archive'
                          ? 'La tarjeta se moverá a Archivadas. Se conserva el historial y podrás restaurarla. Los envíos pausados seguirán pausados.'
                          : 'La tarjeta volverá a Sin archivar. Restaurarla no reanuda ni repite envíos.'}
                    </p>
                    <div className="campaign-controls">
                      <button
                        ref={confirmButton}
                        type="button"
                        disabled={busy}
                        className={`button ${confirmation.action === 'deleteDraft' ? 'campaign-danger-button' : 'primary'}`}
                        onClick={async () => {
                          if (await onManage(c.id, confirmation.action)) {
                            setConfirmation(null);
                            requestAnimationFrame(() =>
                              heading.current?.focus({ preventScroll: true }),
                            );
                          }
                        }}
                      >
                        {busy
                          ? 'Aplicando…'
                          : confirmation.action === 'deleteDraft'
                            ? 'Sí, eliminar borrador'
                            : confirmation.action === 'archive'
                              ? 'Sí, archivar campaña'
                              : 'Sí, restaurar campaña'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        className="button secondary"
                        onClick={() => {
                          setConfirmation(null);
                          initiator.current?.focus();
                        }}
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })
        ) : (
          <p className="empty-state">
            {archived
              ? 'No tienes campañas archivadas.'
              : 'Todavía no hay campañas sin archivar para este perfil.'}
          </p>
        )}
      </div>
    </section>
  );
}
