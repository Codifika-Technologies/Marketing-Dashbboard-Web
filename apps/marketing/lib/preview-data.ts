import type { DashboardData } from './business';
import type { Advisor } from './auth';
// Public fictional fixtures only. Never seed private databases.
export const previewStaff: Advisor[] = [
  {
    agentId: 'demo-marina',
    name: 'Marina Torres',
    email: 'marina@example.test',
    role: 'advisor',
    enabled: true,
  },
  {
    agentId: 'demo-andres',
    name: 'Andrés Vega',
    email: 'andres@example.test',
    role: 'advisor',
    enabled: true,
  },
  {
    agentId: 'demo-lucia',
    name: 'Lucía Ríos',
    email: 'lucia@example.test',
    role: 'advisor',
    enabled: true,
  },
  {
    agentId: 'demo-diego',
    name: 'Diego Moreno',
    email: 'diego@example.test',
    role: 'advisor',
    enabled: true,
  },
];
const solutions = [
  'Software a la medida',
  'Sistemas ERP',
  'Integraciones',
  'Páginas web',
  'Apps móviles',
  'Soporte',
];
const statuses = [
  'new',
  'qualified',
  'proposal',
  'won',
  'pending_booking',
  'won',
  'lost',
  'scheduled',
];
const leads = Array.from({ length: 48 }, (_, i) => {
  const advisor = previewStaff[i % 4];
  const month = i < 12 ? 11 : i < 22 ? 10 : i < 31 ? 9 : i < 38 ? 8 : i < 44 ? 7 : 6;
  return {
    id: `demo-lead-${i + 1}`,
    name: `Contacto de ejemplo ${i + 1}`,
    email: `contacto-${i + 1}@example.test`,
    company: `Empresa de ejemplo ${i + 1}`,
    solution: solutions[i % solutions.length],
    message:
      'Oportunidad ficticia para recorrer el seguimiento y preparar una propuesta de ejemplo.',
    status: statuses[Math.floor(i / 4) % statuses.length],
    agentName: advisor.name,
    agentId: advisor.agentId,
    createdAt: `2026-${String(month).padStart(2, '0')}-${String(27 - (i % 8)).padStart(2, '0')}T15:00:00Z`,
    amountCents: (30_000 + i * 2_500) * 100,
    note: 'Datos de demostración, sin relación con clientes reales.',
  };
});
export const previewData: DashboardData = {
  snapshot: '2026-11-30T18:00:00Z',
  leads,
  stats: {
    leads: leads.length,
    won: leads.filter((l) => l.status === 'won').length,
    active: leads.filter((l) => !['won', 'lost', 'closed'].includes(l.status)).length,
    revenueCents: leads
      .filter((l) => l.status === 'won')
      .reduce((sum, l) => sum + l.amountCents, 0),
  },
  files: previewStaff.flatMap((advisor, i) => [
    {
      id: `demo-file-${i}-contacts`,
      name: `Contactos de ejemplo ${i + 1}.csv`,
      extension: 'csv',
      size: 2048 + i * 600,
      createdAt: '2026-11-28T15:00:00Z',
      ownerId: advisor.agentId,
    },
    {
      id: `demo-file-${i}-brief`,
      name: `Brief comercial de ejemplo ${i + 1}.txt`,
      extension: 'txt',
      size: 1024,
      createdAt: '2026-11-26T15:00:00Z',
      ownerId: advisor.agentId,
    },
  ]),
  contacts: leads.map((l) => ({
    id: `demo-contact-${l.id}`,
    email: l.email,
    name: l.name,
    company: l.company,
    consentAt: '2026-11-27T15:00:00Z',
    consentSource: 'Autorización ficticia de demostración',
    ownerId: l.agentId!,
  })),
  campaigns: [],
  agents: previewStaff.map((s) => ({ id: s.agentId, name: s.name })),
};
export function previewForAdvisor(id: string): DashboardData {
  if (id === 'all') return previewData;
  const own = previewData.leads.filter((l) => l.agentId === id);
  return {
    ...previewData,
    leads: own,
    agents: previewData.agents.filter((a) => a.id === id),
    files: previewData.files.filter((f) => f.ownerId === id),
    contacts: previewData.contacts.filter((c) => c.ownerId === id),
    stats: {
      leads: own.length,
      won: own.filter((l) => l.status === 'won').length,
      active: own.filter((l) => !['won', 'lost', 'closed'].includes(l.status)).length,
      revenueCents: own
        .filter((l) => l.status === 'won')
        .reduce((sum, l) => sum + l.amountCents, 0),
    },
  };
}
