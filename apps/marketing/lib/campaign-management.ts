import { audit, businessDatabase, owned } from './business';
import type { Actor } from './auth';
import { HttpError } from './security';
export type CampaignManagementAction = 'archive' | 'restore' | 'deleteDraft';

export function manageCampaign(actor: Actor, input: Record<string, unknown>) {
  if (
    typeof input.id !== 'string' ||
    !input.id ||
    input.id.length > 100 ||
    typeof input.control !== 'string' ||
    !['archive', 'restore', 'deleteDraft'].includes(String(input.control)) ||
    Object.keys(input).some((key) => !['action', 'id', 'control', 'confirmed'].includes(key))
  )
    throw new HttpError(400, 'Selecciona una campaña y una acción válida.');
  const { id, control } = input;
  const db = businessDatabase();
  db.exec('BEGIN IMMEDIATE');
  try {
    const campaign = owned(actor, 'marketing_campaigns', id) as { status: string } | undefined;
    if (!campaign) throw new HttpError(404, 'Campaña no encontrada.');
    if (control === 'deleteDraft') {
      if (input.confirmed !== true)
        throw new HttpError(400, 'Confirma la eliminación del borrador.');
      const recipients = db
        .prepare('SELECT COUNT(*) AS count FROM marketing_recipients WHERE campaign_id=?')
        .get(id) as { count: number };
      if (campaign.status !== 'draft' || recipients.count)
        throw new HttpError(
          409,
          'Solo puedes eliminar borradores sin envíos. Archiva las campañas procesadas.',
        );
      for (const table of [
        'marketing_campaign_content',
        'marketing_campaign_audience',
        'marketing_campaign_attachments',
        'marketing_campaign_archives',
      ])
        db.prepare(`DELETE FROM ${table} WHERE campaign_id=?`).run(id);
      db.prepare('DELETE FROM marketing_campaigns WHERE id=? AND owner_id=?').run(id, actor.userId);
      // Keep uploaded files and shared attachments; only this unsent draft is removed.
      audit(actor, 'campaign.draft_deleted', id);
    } else if (control === 'archive') {
      const processing = db
        .prepare(
          "SELECT COUNT(*) AS count FROM marketing_recipients WHERE campaign_id=? AND status='processing'",
        )
        .get(id) as { count: number };
      if (!['completed', 'paused', 'needs_review'].includes(campaign.status) || processing.count)
        throw new HttpError(
          409,
          'Pausa la campaña y espera a que terminen los correos en tránsito antes de archivarla.',
        );
      const result = db
        .prepare(
          'INSERT INTO marketing_campaign_archives VALUES(?,?) ON CONFLICT(campaign_id) DO NOTHING',
        )
        .run(id, new Date().toISOString());
      if (result.changes) audit(actor, 'campaign.archived', id);
    } else {
      const result = db
        .prepare('DELETE FROM marketing_campaign_archives WHERE campaign_id=?')
        .run(id);
      if (result.changes) audit(actor, 'campaign.restored', id);
    }
    db.exec('COMMIT');
    return { updated: true, control };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
