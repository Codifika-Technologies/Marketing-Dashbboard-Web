import type { CampaignRecord } from '../components/CampaignProgress';
import { previewStaff } from './preview-data';
export type DemoCampaign = CampaignRecord & { simulateFailure: boolean };
export function demoCampaign(
  ownerId: string,
  id: string,
  name: string,
  total: number,
): DemoCampaign {
  return {
    id,
    name,
    subject: 'Conectemos tu siguiente proyecto',
    body: 'Mensaje ficticio para presentar las soluciones de Codifika.',
    ownerId,
    ownerName: previewStaff.find((a) => a.agentId === ownerId)?.name || 'Asesor de ejemplo',
    attachments: [],
    createdAt: '2026-11-30T18:00:00Z',
    total,
    accepted: 0,
    pending: total,
    processing: 0,
    failed: 0,
    uncertain: 0,
    suppressed: 0,
    delivered: 0,
    bounced: 0,
    complained: 0,
    status: 'queued',
    simulateFailure: total >= 10,
  };
}
export function initialDemoCampaigns(): DemoCampaign[] {
  return previewStaff.map((a, i) => {
    const c = demoCampaign(
      a.agentId,
      `demo-campaign-${i}`,
      [
        'Presentación de servicios',
        'Seguimiento de propuestas',
        'Invitación a demostración',
        'Nuevas oportunidades',
      ][i],
      48 + i * 16,
    );
    if (i === 0) return { ...c, status: 'completed', accepted: c.total, pending: 0 };
    return {
      ...c,
      status: i === 1 ? 'paused' : 'draft',
      accepted: i === 1 ? 16 : 0,
      pending: c.total - (i === 1 ? 16 : 0),
    };
  });
}
export function advanceDemoCampaigns(campaigns: DemoCampaign[]): DemoCampaign[] {
  return campaigns.map((c) => {
    if (!['queued', 'sending'].includes(c.status)) return c;
    if (c.status === 'queued') return { ...c, status: 'sending' };
    const processed = c.accepted + c.failed + c.uncertain + c.suppressed;
    const next = Math.min(c.total, processed + Math.max(1, Math.ceil(c.total / 14)));
    const failed = next === c.total && c.simulateFailure ? 1 : c.failed;
    return {
      ...c,
      accepted: next - failed - c.uncertain - c.suppressed,
      failed,
      pending: c.total - next,
      status: next === c.total ? (failed ? 'needs_review' : 'completed') : 'sending',
    };
  });
}
export function controlDemoCampaign(
  c: DemoCampaign,
  action: 'pause' | 'resume' | 'retry',
): DemoCampaign {
  if (action === 'pause' && ['queued', 'sending'].includes(c.status))
    return { ...c, status: 'paused' };
  if (action === 'resume' && c.status === 'paused') return { ...c, status: 'queued' };
  if (action === 'retry' && c.failed > 0)
    return {
      ...c,
      failed: 0,
      pending: c.total - c.accepted - c.suppressed - c.uncertain,
      status: 'queued',
      simulateFailure: false,
    };
  return c;
}
