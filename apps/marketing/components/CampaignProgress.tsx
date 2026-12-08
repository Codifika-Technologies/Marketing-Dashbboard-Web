'use client';
import { Mail, Pause, Play, RotateCcw } from 'lucide-react';
import type { DashboardData } from '@/lib/business';
import { AttachmentList } from './CampaignAttachments';
export type CampaignRecord = DashboardData['campaigns'][number];
const labels: Record<string, string> = {
  draft: 'Borrador',
  queued: 'En cola',
  sending: 'Procesando',
  completed: 'Completada',
  paused: 'Pausada',
  needs_review: 'Revisar incidencias',
};
export default function CampaignProgress({
  campaigns,
  demo = false,
  onControl,
}: {
  campaigns: CampaignRecord[];
  demo?: boolean;
  onControl?: (id: string, action: 'pause' | 'resume' | 'retry') => void;
}) {
  const visible = campaigns;
  return (
    <section
      className="panel campaign-monitor"
      aria-label={demo ? 'Progreso simulado de campañas' : 'Progreso de campañas'}
    >
      <div className="panel-heading">
        <div>
          <h2>{demo ? 'Así avanzan las campañas' : 'Progreso de campañas'}</h2>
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
                  <span className={`badge status-${c.status}`}>{labels[c.status] || c.status}</span>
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
                {onControl && (
                  <div className="campaign-controls">
                    {['sending', 'queued'].includes(c.status) && (
                      <button className="text-button" onClick={() => onControl(c.id, 'pause')}>
                        <Pause size={15} aria-hidden="true" />
                        Pausar<span className="sr-only"> {c.name}</span>
                      </button>
                    )}
                    {c.status === 'paused' && (
                      <button className="text-button" onClick={() => onControl(c.id, 'resume')}>
                        <Play size={15} aria-hidden="true" />
                        Continuar<span className="sr-only"> {c.name}</span>
                      </button>
                    )}
                    {c.failed > 0 && (
                      <button className="text-button" onClick={() => onControl(c.id, 'retry')}>
                        <RotateCcw size={15} aria-hidden="true" />
                        Reintentar incidencia (demo)<span className="sr-only"> {c.name}</span>
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })
        ) : (
          <p className="empty-state">Todavía no hay campañas para este perfil.</p>
        )}
      </div>
    </section>
  );
}
