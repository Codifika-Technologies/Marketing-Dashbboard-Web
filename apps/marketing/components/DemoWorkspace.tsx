'use client';
import { useEffect, useState } from 'react';
import Dashboard from './Dashboard';
import DemoCampaigns from './DemoCampaigns';
import { previewForAdvisor, previewStaff } from '@/lib/preview-data';
import {
  advanceDemoCampaigns,
  controlDemoCampaign,
  initialDemoCampaigns,
} from '@/lib/demo-campaigns';

export default function DemoWorkspace() {
  const member = previewStaff[0];
  const [revision, setRevision] = useState(0);
  const [campaigns, setCampaigns] = useState(() =>
    initialDemoCampaigns().filter((c) => c.ownerId === member.agentId),
  );
  const running = campaigns.some((c) => ['queued', 'sending'].includes(c.status));
  useEffect(() => {
    if (!running) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const schedule = () => {
      clearInterval(timer);
      if (!document.hidden) timer = setInterval(() => setCampaigns(advanceDemoCampaigns), 1000);
    };
    schedule();
    document.addEventListener('visibilitychange', schedule);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [running]);
  return (
    <Dashboard
      key={revision}
      initial={previewForAdvisor(member.agentId)}
      actor={{ name: member.name, email: member.email, role: 'advisor', userId: member.agentId }}
      providerReady={false}
      demo
      demoControls={
        <div className="demo-profile-toolbar">
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setCampaigns(initialDemoCampaigns().filter((c) => c.ownerId === member.agentId));
              setRevision((r) => r + 1);
            }}
          >
            Reiniciar demostración
          </button>
        </div>
      }
      demoCampaignCount={campaigns.length}
      demoCampaigns={
        <DemoCampaigns
          persona={member.agentId}
          campaigns={campaigns}
          onAdd={(campaign) => setCampaigns((all) => [campaign, ...all].slice(0, 40))}
          onControl={(id, action) =>
            setCampaigns((all) =>
              all.map((c) => (c.id === id ? controlDemoCampaign(c, action) : c)),
            )
          }
        />
      }
    />
  );
}
