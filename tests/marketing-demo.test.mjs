import test from 'node:test';
import assert from 'node:assert/strict';
import '../apps/marketing/scripts/register-ts.mjs';
const { previewData, previewStaff, previewForAdvisor } =
  await import('../apps/marketing/lib/preview-data.ts');
const { advanceDemoCampaigns, controlDemoCampaign, demoCampaign } =
  await import('../apps/marketing/lib/demo-campaigns.ts');
test('fictional profiles partition records and keep consistent totals', () => {
  assert.equal(previewStaff.length, 4);
  assert.equal(previewData.leads.length, 48);
  const profiles = previewStaff.map((a) => previewForAdvisor(a.agentId));
  assert.equal(
    profiles.reduce((n, p) => n + p.stats.leads, 0),
    previewData.stats.leads,
  );
  assert.equal(
    profiles.reduce((n, p) => n + p.stats.revenueCents, 0),
    previewData.stats.revenueCents,
  );
  for (let i = 0; i < profiles.length; i++) {
    const p = profiles[i],
      id = previewStaff[i].agentId;
    assert(p.leads.every((l) => l.agentId === id && l.email.endsWith('@example.test')));
    assert(p.files.every((f) => f.ownerId === id));
    assert(p.contacts.every((c) => c.ownerId === id));
  }
});
test('simulation conserves recipients through pause, failure and retry without duplicate acceptance', () => {
  let campaign = demoCampaign('demo-marina', 'fixture', 'Fixture campaign', 12);
  const paused = controlDemoCampaign(campaign, 'pause');
  assert.deepEqual(advanceDemoCampaigns([paused]), [paused]);
  campaign = controlDemoCampaign(paused, 'resume');
  for (let i = 0; i < 30; i++) {
    [campaign] = advanceDemoCampaigns([campaign]);
    assert.equal(
      campaign.accepted +
        campaign.pending +
        campaign.processing +
        campaign.failed +
        campaign.uncertain +
        campaign.suppressed,
      campaign.total,
    );
    assert(campaign.accepted <= 12 && campaign.pending >= 0);
  }
  assert.equal(campaign.status, 'needs_review');
  assert.equal(campaign.accepted, 11);
  assert.equal(campaign.failed, 1);
  campaign = controlDemoCampaign(campaign, 'retry');
  for (let i = 0; i < 5; i++) [campaign] = advanceDemoCampaigns([campaign]);
  assert.equal(campaign.status, 'completed');
  assert.equal(campaign.accepted, 12);
  assert.equal(campaign.failed, 0);
});
