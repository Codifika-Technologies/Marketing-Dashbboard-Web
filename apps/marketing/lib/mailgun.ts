import { validEmail } from './email';
import { DeliveryUncertainError, prepareEmailMessage, type DeliveryMessage } from './email-message';
export { DeliveryUncertainError } from './email-message';
export function mailgunConfiguration() {
  const region = process.env.MAILGUN_REGION === 'eu' ? 'eu' : 'us';
  const domain = process.env.MAILGUN_DOMAIN || '';
  const from = process.env.MAILGUN_FROM || '';
  const configured = Boolean(
    process.env.MAILGUN_API_KEY &&
    /^[a-z0-9.-]+$/i.test(domain) &&
    domain.includes('.') &&
    validEmail(from) &&
    !/[\r\n]/.test(from),
  );
  return {
    configured,
    domain,
    from,
    region,
    enabled: configured && process.env.MARKETING_SEND_ENABLED === 'true',
  };
}
export async function sendMailgunEmail(message: DeliveryMessage) {
  const { html, images, attachments } = prepareEmailMessage(message);
  const config = mailgunConfiguration();
  if (!config.configured) throw new Error('Mail delivery unavailable');
  const body = new FormData();
  body.set('from', `Codifika <${config.from}>`);
  body.set('to', message.to);
  body.set('subject', message.subject);
  body.set('text', message.text);
  if (html) body.set('html', html);
  body.set('o:tracking', 'no');
  body.set('o:tracking-opens', 'no');
  body.set('o:tracking-clicks', 'no');
  for (const image of images) {
    body.append(
      'inline',
      new Blob([new Uint8Array(image.buffer)], { type: image.contentType }),
      image.cid,
    );
  }
  for (const file of attachments) {
    body.append(
      'attachment',
      new Blob([new Uint8Array(file.buffer)], { type: file.contentType }),
      file.name,
    );
  }
  if (message.tag) body.set('o:tag', message.tag);
  if (message.unsubscribeUrl) {
    body.set('h:List-Unsubscribe', `<${message.unsubscribeUrl}>`);
    body.set('h:List-Unsubscribe-Post', 'List-Unsubscribe=One-Click');
  }
  let response: Response;
  try {
    response = await fetch(
      `https://${config.region === 'eu' ? 'api.eu.mailgun.net' : 'api.mailgun.net'}/v3/${config.domain}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`api:${process.env.MAILGUN_API_KEY}`).toString('base64')}`,
        },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(12000),
      },
    );
  } catch {
    throw new DeliveryUncertainError('Delivery outcome unknown');
  }
  if (!response.ok) throw new Error(`Provider rejected request (${response.status})`);
  const result = (await response.json()) as { id?: string };
  return result.id || 'accepted';
}
