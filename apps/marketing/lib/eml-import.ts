import PostalMime, { type Address } from 'postal-mime';
import { validateAttachment, validateAttachmentSet } from './attachment-policy';
import {
  cleanEmailHtml,
  emailContentIds,
  emailContentLimits,
  emailText,
  textEmailHtml,
} from './email-content';
import { validEmail } from './email';

export type ImportedEmail = {
  subject: string;
  body: string;
  html: string;
  recipients: string[];
  files: { name: string; mime: string; bytes: Uint8Array; cid?: string }[];
  externalImages: boolean;
};
function addresses(values: Address[] = []): string[] {
  return values.flatMap((value) =>
    'group' in value
      ? addresses(value.group)
      : value.address
        ? [value.address.trim().toLowerCase()]
        : [],
  );
}
export async function importEmail(bytes: Uint8Array): Promise<ImportedEmail> {
  if (!bytes.length || bytes.length > emailContentLimits.emlBytes)
    throw new Error('Selecciona un archivo .eml de hasta 15 MB.');
  let parsed;
  try {
    parsed = await PostalMime.parse(bytes, {
      maxNestingDepth: 12,
      maxHeadersSize: 65536,
      maxPartCount: 64,
      maxRfc822NestingDepth: 2,
      forceRfc822Attachments: true,
    });
  } catch {
    throw new Error('No pudimos interpretar este archivo .eml. Revisa su formato.');
  }
  if (!parsed.subject || (!parsed.html && !parsed.text))
    throw new Error('El archivo no contiene asunto y mensaje de correo.');
  const subject = parsed.subject.trim();
  if (subject.length < 3 || subject.length > 160 || /[\r\n]/.test(subject))
    throw new Error('El asunto del correo debe contener entre 3 y 160 caracteres.');
  const recipients = [
    ...new Set(addresses([...(parsed.to || []), ...(parsed.cc || []), ...(parsed.bcc || [])])),
  ];
  if (
    recipients.length > 500 ||
    recipients.some((value) => !validEmail(value) || value.length > 254)
  )
    throw new Error('Revisa los destinatarios del correo. Se admiten hasta 500.');
  const source = parsed.html || textEmailHtml(parsed.text || '');
  const referenced = new Set(
    [...source.matchAll(/\bsrc\s*=\s*["']?cid:([^\s"'>]+)/gi)].map((match) => {
      try {
        return decodeURIComponent(match[1]);
      } catch {
        return '';
      }
    }),
  );
  const cidMap = new Map<string, string>();
  const files = parsed.attachments.map((attachment, index) => {
    const content = attachment.content;
    if (!(content instanceof ArrayBuffer || content instanceof Uint8Array))
      throw new Error('No pudimos leer un adjunto del correo.');
    const data = new Uint8Array(content);
    const name = attachment.filename || `adjunto-${index + 1}`;
    const info = validateAttachment(name, data, attachment.mimeType);
    const originalCid = attachment.contentId?.replace(/^<|>$/g, '');
    let cid: string | undefined;
    if (originalCid && referenced.has(originalCid)) {
      if (!info.mime.startsWith('image/'))
        throw new Error('Una imagen del mensaje no tiene un formato compatible.');
      if (cidMap.has(originalCid))
        throw new Error('El correo contiene identificadores de imagen repetidos.');
      cid = `imagen-${index + 1}.${info.extension}`;
      cidMap.set(originalCid, cid);
    }
    return { name: info.name, mime: info.mime, bytes: data, cid };
  });
  validateAttachmentSet(files.map((file) => ({ size: file.bytes.length })));
  if ([...referenced].some((cid) => !cidMap.has(cid)))
    throw new Error(
      'El correo no incluye todas sus imágenes incrustadas. Exporta de nuevo el mensaje completo.',
    );
  const html = cleanEmailHtml(source, cidMap);
  const body = emailText(html);
  if (body.length < 20 || body.length > emailContentLimits.textLength)
    throw new Error('El mensaje debe contener entre 20 y 20,000 caracteres de texto.');
  if (emailContentIds(html).length !== cidMap.size)
    throw new Error('No pudimos recuperar todas las imágenes del mensaje.');
  return {
    subject,
    body,
    html,
    recipients,
    files,
    externalImages: /<img\b[^>]*\bsrc\s*=\s*["']?(?:https?:|\/\/|data:)/i.test(source),
  };
}
