import { businessDatabase } from './business';

const day = 86400000;
// Observed account quota in Ohio, not a live AWS quota lookup.
export function deliveryPolicy() {
  const integer = (name: string, fallback: number, maximum: number) => {
    const raw = process.env[name];
    const value = raw === undefined || raw === '' ? fallback : Number(raw);
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum) return null;
    return value;
  };
  const advisor = integer('MARKETING_ADVISOR_DAILY_LIMIT', 300, 50000);
  const global = integer('MARKETING_GLOBAL_DAILY_LIMIT', 3000, 50000);
  const rate = integer('MARKETING_SEND_RATE_PER_SECOND', 1, 14);
  return advisor && global && rate && advisor <= global ? { advisor, global, rate } : null;
}

export function deliveryBudget(ownerId: string, now = Date.now()) {
  const policy = deliveryPolicy();
  const db = businessDatabase();
  const usage = db
    .prepare(
      'SELECT COUNT(*) AS total,COALESCE(SUM(owner_id=?),0) AS own,MIN(attempted_at) AS oldest,MIN(CASE WHEN owner_id=? THEN attempted_at END) AS ownOldest FROM marketing_send_attempts WHERE attempted_at>?',
    )
    .get(ownerId, ownerId, now - day) as {
    total: number;
    own: number;
    oldest: number | null;
    ownOldest: number | null;
  };
  const hold = db.prepare('SELECT reason FROM marketing_delivery_hold WHERE id=1').get();
  const reason = !policy
    ? 'configuration'
    : hold
      ? 'review'
      : usage.total >= policy.global
        ? 'global'
        : usage.own >= policy.advisor
          ? 'advisor'
          : null;
  // Only the signed-in advisor's consumption is exposed, never colleagues' activity.
  return {
    limit: policy?.advisor || 0,
    used: usage.own,
    remaining: policy ? Math.max(0, policy.advisor - usage.own) : 0,
    rate: policy?.rate || 0,
    reason,
    retryAt:
      reason === 'advisor' || reason === 'global'
        ? new Date(
            ((reason === 'advisor' ? usage.ownOldest : usage.oldest) ?? now) + day,
          ).toISOString()
        : null,
  };
}

export function nextDeliveryDelay(now = Date.now()) {
  const policy = deliveryPolicy();
  if (!policy) return 0;
  const last = businessDatabase()
    .prepare('SELECT MAX(attempted_at) AS time FROM marketing_send_attempts')
    .get() as { time: number | null };
  return Math.max(0, (last.time ?? 0) + Math.ceil(1000 / policy.rate) - now);
}

export function reserveDelivery(recipientId: string, ownerId: string, now = Date.now()) {
  const db = businessDatabase();
  db.exec('BEGIN IMMEDIATE');
  try {
    const budget = deliveryBudget(ownerId, now);
    const reason = budget.reason || (nextDeliveryDelay(now) > 0 ? 'rate' : null);
    if (reason) {
      db.exec('COMMIT');
      return reason;
    }
    const added = db
      .prepare("INSERT OR IGNORE INTO marketing_send_attempts VALUES(?,?,?,'reserved',NULL)")
      .run(recipientId, ownerId, now);
    db.exec('COMMIT');
    return added.changes ? null : 'duplicate';
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function finishDelivery(
  recipientId: string,
  state: 'accepted' | 'rejected' | 'unknown',
  providerId?: string,
) {
  businessDatabase()
    .prepare('UPDATE marketing_send_attempts SET state=?,provider_id=? WHERE recipient_id=?')
    .run(state, providerId || null, recipientId);
}

export function suppressEmail(email: string, reason: string) {
  const db = businessDatabase();
  db.prepare('INSERT OR IGNORE INTO marketing_suppressions VALUES(?,?,?)').run(
    email,
    reason,
    new Date().toISOString(),
  );
  db.prepare(
    "UPDATE marketing_recipients SET status='suppressed',token='' WHERE email=? AND status='pending'",
  ).run(email);
}

export function evaluateDeliveryHealth(now = Date.now()) {
  const db = businessDatabase();
  const counts = db
    .prepare(
      `SELECT COUNT(*) AS sent,COALESCE(SUM(d.state='bounced'),0) AS bounced,COALESCE(SUM(d.state='complained'),0) AS complained
    FROM marketing_send_attempts a LEFT JOIN marketing_recipient_delivery d ON d.recipient_id=a.recipient_id
    WHERE a.attempted_at>? AND a.state!='rejected'`,
    )
    .get(now - day) as { sent: number; bounced: number; complained: number };
  const reason = counts.complained
    ? 'complaint'
    : counts.sent >= 50 && counts.bounced / counts.sent >= 0.02
      ? 'bounce-rate'
      : null;
  if (reason)
    db.prepare('INSERT OR IGNORE INTO marketing_delivery_hold VALUES(1,?,?)').run(reason, now);
}
