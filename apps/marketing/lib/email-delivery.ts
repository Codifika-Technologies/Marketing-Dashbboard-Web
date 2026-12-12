import { mailgunConfiguration, sendMailgunEmail } from './mailgun';
import { sesConfiguration, sesSender, sendSesEmail, type SenderAccount } from './ses';
import type { DeliveryMessage } from './email-message';
export { DeliveryUncertainError } from './email-message';

export function deliveryConfiguration() {
  const provider = process.env.MARKETING_EMAIL_PROVIDER || 'mailgun';
  if (provider === 'ses') return { provider, ...sesConfiguration() };
  if (provider === 'mailgun') return { provider, ...mailgunConfiguration() };
  return { provider, configured: false, enabled: false };
}

export function senderReady(account: SenderAccount) {
  const config = deliveryConfiguration();
  return config.enabled && (config.provider === 'mailgun' || Boolean(sesSender(account)));
}

export async function sendCampaignEmail(message: DeliveryMessage, account: SenderAccount) {
  const config = deliveryConfiguration();
  if (!senderReady(account)) throw new Error('Campaign delivery disabled or sender unavailable');
  if (config.provider === 'ses') return sendSesEmail(message, account);
  return sendMailgunEmail(message);
}
