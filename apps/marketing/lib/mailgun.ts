import { validEmail } from './email';
import { validateAttachment, validateAttachmentSet } from './attachment-policy';
import { cleanEmailHtml, emailContentIds, escapeEmailText, validContentId } from './email-content';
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
export class DeliveryUncertainError extends Error {}
export async function sendMailgunEmail(message: {
  to: string;
  subject: string;
  text: string;
  html?: string;
  inlineImages?: { cid: string; contentType: string; buffer: Uint8Array }[];
  unsubscribeUrl?: string;
  tag?: string;
  attachments?: { name: string; contentType: string; buffer: Uint8Array }[];
}) {
  if (!validEmail(message.to) || /[\r\n]/.test(message.subject) || message.subject.length > 180)
    throw new Error('Invalid mail fields');
  const config = mailgunConfiguration();
  if (!config.configured) throw new Error('Mail delivery unavailable');
  const body = new FormData();
  body.set('from', `Codifika <${config.from}>`);
  body.set('to', message.to);
  body.set('subject', message.subject);
  body.set('text', message.text);
  const html = message.html ? cleanEmailHtml(message.html) : '';
  const images = message.inlineImages || [];
  const references = emailContentIds(html);
  if (
    new Set(images.map((image) => image.cid)).size !== images.length ||
    references.length !== images.length ||
    images.some((image) => !validContentId(image.cid) || !references.includes(image.cid))
  )
    throw new Error('Invalid inline images');
  if (html)
    body.set(
      'html',
      html +
        (message.unsubscribeUrl
          ? `<p>Codifika Technologies<br><a href="${escapeEmailText(message.unsubscribeUrl)}">Dejar de recibir estas comunicaciones</a></p>`
          : ''),
    );
  body.set('o:tracking', 'no');
  body.set('o:tracking-opens', 'no');
  body.set('o:tracking-clicks', 'no');
  validateAttachmentSet(
    [...(message.attachments || []), ...images].map((file) => ({ size: file.buffer.length })),
  );
  for (const image of images) {
    const info = validateAttachment(image.cid, image.buffer, image.contentType);
    if (!info.mime.startsWith('image/')) throw new Error('Invalid inline image type');
    body.append(
      'inline',
      new Blob([new Uint8Array(image.buffer)], { type: image.contentType }),
      image.cid,
    );
  }
  for (const file of message.attachments || []) {
    validateAttachment(file.name, file.buffer, file.contentType);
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
