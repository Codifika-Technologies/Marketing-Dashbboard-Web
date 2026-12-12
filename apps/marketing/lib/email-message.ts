import { validEmail } from './email';
import { validateAttachment, validateAttachmentSet } from './attachment-policy';
import { cleanEmailHtml, emailContentIds, escapeEmailText, validContentId } from './email-content';

export type DeliveryMessage = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  inlineImages?: { cid: string; contentType: string; buffer: Uint8Array }[];
  unsubscribeUrl?: string;
  tag?: string;
  recipientId?: string;
  attachments?: { name: string; contentType: string; buffer: Uint8Array }[];
};

export class DeliveryUncertainError extends Error {}

export function prepareEmailMessage(message: DeliveryMessage) {
  if (!validEmail(message.to) || /[\r\n]/.test(message.subject) || message.subject.length > 180)
    throw new Error('Invalid mail fields');
  if (message.unsubscribeUrl) {
    const url = new URL(message.unsubscribeUrl);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      /[\r\n]/.test(message.unsubscribeUrl)
    )
      throw new Error('Invalid unsubscribe URL');
  }
  let html = message.html ? cleanEmailHtml(message.html) : '';
  const images = message.inlineImages || [];
  const attachments = message.attachments || [];
  const references = emailContentIds(html);
  if (
    new Set(images.map((image) => image.cid)).size !== images.length ||
    references.length !== images.length ||
    images.some((image) => !validContentId(image.cid) || !references.includes(image.cid))
  )
    throw new Error('Invalid inline images');
  validateAttachmentSet([...attachments, ...images].map((file) => ({ size: file.buffer.length })));
  for (const image of images) {
    const info = validateAttachment(image.cid, image.buffer, image.contentType);
    if (!info.mime.startsWith('image/')) throw new Error('Invalid inline image type');
  }
  for (const file of attachments) validateAttachment(file.name, file.buffer, file.contentType);
  if (html && message.unsubscribeUrl)
    html += `<p>Codifika Technologies<br><a href="${escapeEmailText(message.unsubscribeUrl)}">Dejar de recibir estas comunicaciones</a></p>`;
  return { html, images, attachments };
}
