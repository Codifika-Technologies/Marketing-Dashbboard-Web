'use client';
import CampaignStudio from './CampaignStudio';
import { demoCampaign, type DemoCampaign } from '@/lib/demo-campaigns';
import { previewForAdvisor } from '@/lib/preview-data';
export default function DemoCampaigns({
  persona,
  campaigns,
  onAdd,
  onControl,
}: {
  persona: string;
  campaigns: DemoCampaign[];
  onAdd: (campaign: DemoCampaign) => void;
  onControl: (id: string, action: 'pause' | 'resume' | 'retry') => void;
}) {
  return (
    <CampaignStudio
      demo
      providerReady={false}
      contacts={previewForAdvisor(persona).contacts}
      campaigns={campaigns}
      onControl={onControl}
      onSimulate={(value) => {
        const campaign = demoCampaign(persona, crypto.randomUUID(), value.subject, value.count);
        onAdd({
          ...campaign,
          body: value.body,
          subject: value.subject,
          attachments: value.attachments,
        });
      }}
    />
  );
}
