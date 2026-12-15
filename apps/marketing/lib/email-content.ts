import sanitizeHtml from 'sanitize-html';
import type { AttachmentSummary } from './attachment-policy';

export const emailContentLimits = {
  htmlBytes: 120000,
  textLength: 20000,
  emlBytes: 15 * 1024 * 1024,
} as const;
export const emailLayoutLimits = {
  messageWidth: 600,
  imageWidth: 560,
  signatureImageWidth: 240,
} as const;
export type InlineImageFile = { cid: string; file: File; src: string };
export type InlineImageSummary = AttachmentSummary & { cid: string };
export type EmailMessage = { body: string; html: string; images: InlineImageFile[] };
export const emptyEmailMessage = (): EmailMessage => ({ body: '', html: '', images: [] });
export const validContentId = (id: string) => /^[a-zA-Z0-9][a-zA-Z0-9._@+-]{0,119}$/.test(id);
export const escapeEmailText = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
const length = /^(?:0|\d{1,4}(?:\.\d{1,2})?(?:px|em|rem|%))$/;
const color = /^(?:#[a-f\d]{3,8}|[a-z]{3,20}|rgba?\([\d.,%\s]+\))$/i;
const policy: sanitizeHtml.IOptions = {
  allowedTags: [
    'p',
    'div',
    'span',
    'br',
    'hr',
    'strong',
    'b',
    'em',
    'i',
    'u',
    's',
    'a',
    'img',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'ul',
    'ol',
    'li',
    'blockquote',
    'pre',
    'code',
    'table',
    'thead',
    'tbody',
    'tfoot',
    'tr',
    'td',
    'th',
    'font',
    'center',
  ],
  allowedAttributes: {
    '*': ['style', 'align', 'dir'],
    a: ['href', 'title', 'target', 'rel'],
    img: ['src', 'alt', 'width', 'height'],
    div: ['data-email-section'],
    table: ['width', 'cellpadding', 'cellspacing', 'border', 'role'],
    td: ['width', 'height', 'colspan', 'rowspan', 'valign', 'bgcolor'],
    th: ['colspan', 'rowspan', 'scope'],
    font: ['color', 'face', 'size'],
  },
  allowedStyles: {
    '*': {
      color: [color],
      'background-color': [color],
      'font-size': [length],
      'font-family': [/^[a-z\s,'"-]{1,150}$/i],
      'font-weight': [/^(?:[1-9]00|normal|bold|bolder|lighter)$/],
      'font-style': [/^(normal|italic)$/],
      'text-align': [/^(left|right|center|justify)$/],
      'text-decoration': [/^(none|underline|line-through)$/],
      'line-height': [/^[\d.]{1,5}(?:px|em|%)?$/],
      width: [length],
      height: [length, /^auto$/],
      'max-width': [length],
      'border-collapse': [/^(collapse|separate)$/],
      'margin-top': [length],
      'margin-bottom': [length],
      'padding-top': [length],
      'padding-bottom': [length],
      'padding-left': [length],
      'padding-right': [length],
    },
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: { img: ['cid'] },
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
  nonTextTags: [
    'script',
    'style',
    'textarea',
    'option',
    'svg',
    'math',
    'template',
    'iframe',
    'object',
    'form',
  ],
  exclusiveFilter: (frame) => frame.tag === 'img' && !frame.attribs.src,
};
function boundedWidth(attributes: Record<string, string>, maximum: number) {
  const widths = [attributes.width];
  for (const match of (attributes.style || '').matchAll(
    /(?:^|;)\s*(?:width|max-width)\s*:\s*(\d+(?:\.\d+)?)(?:px)?\s*(?:!important)?(?=;|$)/gi,
  ))
    widths.push(match[1]);
  return Math.max(
    1,
    Math.floor(
      Math.min(
        maximum,
        ...widths
          .filter((width) => /^\d+(?:\.\d+)?$/.test(width || '') && Number(width) > 0)
          .map(Number),
      ),
    ),
  );
}
function responsiveAttributes(attributes: Record<string, string>, maximum: number, image = false) {
  const width = boundedWidth(attributes, maximum);
  const style = (attributes.style || '')
    .split(';')
    .filter((declaration) => !/^\s*(?:width|max-width|height|max-height)\s*:/i.test(declaration))
    .filter(Boolean)
    .join(';');
  const rest = { ...attributes };
  delete rest.height;
  return {
    ...rest,
    width: String(width),
    style: `${style ? style + ';' : ''}width:${width}px;max-width:100%${image ? ';height:auto' : ''}`,
  };
}
export function cleanEmailHtml(
  value: string,
  cidMap?: ReadonlyMap<string, string>,
  section: 'message' | 'signature' = 'message',
) {
  if (new TextEncoder().encode(value).length > emailContentLimits.htmlBytes)
    throw new Error('El contenido HTML admite hasta 120 KB.');
  const sections: boolean[] = [];
  const cleaned = sanitizeHtml(value, {
    ...policy,
    onOpenTag: (name, attributes) => {
      sections.push(
        section === 'signature' ||
          sections.at(-1) === true ||
          (name === 'div' && attributes['data-email-section'] === 'signature'),
      );
    },
    onCloseTag: () => {
      sections.pop();
    },
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: { ...attribs, target: '_blank', rel: 'noopener noreferrer' },
      }),
      div: (tagName, attribs) => {
        const { 'data-email-section': marker, ...rest } = attribs;
        return {
          tagName,
          attribs: { ...rest, ...(marker === 'signature' ? { 'data-email-section': marker } : {}) },
        };
      },
      table: (tagName, attribs) => ({
        tagName,
        attribs: responsiveAttributes(attribs, emailLayoutLimits.imageWidth),
      }),
      img: (tagName, attribs) => {
        let cid = attribs.src?.match(/^cid:(.+)$/i)?.[1] || '';
        try {
          cid = decodeURIComponent(cid).replace(/^<|>$/g, '');
        } catch {
          cid = '';
        }
        cid = cidMap ? cidMap.get(cid) || '' : cid;
        return {
          tagName,
          attribs: {
            ...responsiveAttributes(
              attribs,
              sections.at(-1)
                ? emailLayoutLimits.signatureImageWidth
                : emailLayoutLimits.imageWidth,
              true,
            ),
            alt: attribs.alt ?? 'Imagen del mensaje',
            src: validContentId(cid) ? `cid:${cid}` : '',
          },
        };
      },
    },
  });
  if (new TextEncoder().encode(cleaned).length > emailContentLimits.htmlBytes)
    throw new Error('El contenido HTML admite hasta 120 KB.');
  return cleaned;
}
export function emailText(html: string) {
  const text = sanitizeHtml(
    html.replace(/<br\s*\/?\s*>|<\/(?:p|div|h[1-6]|li|tr|blockquote)>/gi, '\n'),
    { allowedTags: [], allowedAttributes: {} },
  );
  return text
    .replace(
      /&(amp|lt|gt|quot|apos|#39|#x27|nbsp);/gi,
      (token) =>
        ({
          '&amp;': '&',
          '&lt;': '<',
          '&gt;': '>',
          '&quot;': '"',
          '&apos;': "'",
          '&#39;': "'",
          '&#x27;': "'",
          '&nbsp;': ' ',
        })[token.toLowerCase()] || token,
    )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
export function textEmailHtml(text: string) {
  return `<p>${escapeEmailText(text).replace(/\n/g, '<br>')}</p>`;
}
export function emailContentIds(html: string) {
  return [...new Set([...html.matchAll(/\bsrc="cid:([^"]+)"/g)].map((match) => match[1]))];
}
export function previewEmailHtml(
  html: string,
  sources: ReadonlyMap<string, string>,
  editable = false,
) {
  const clean = cleanEmailHtml(html);
  return sanitizeHtml(clean, {
    ...policy,
    allowedSchemesByTag: { img: ['data'] },
    allowedAttributes: {
      ...policy.allowedAttributes,
      img: ['src', 'alt', 'width', 'height', ...(editable ? ['data-cid'] : [])],
    },
    transformTags: {
      img: (tagName, attribs) => {
        const cid = attribs.src?.slice(4),
          src = sources.get(cid) || '';
        return {
          tagName,
          attribs: {
            ...attribs,
            src: /^data:image\/(png|jpeg|webp);base64,[a-z\d+/=]+$/i.test(src) ? src : '',
            ...(editable ? { 'data-cid': cid } : {}),
          },
        };
      },
      a: (tagName, attribs) => ({ tagName, attribs: { title: attribs.href || '' } }),
    },
  });
}
export function fileDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('No pudimos leer la imagen.'));
    reader.readAsDataURL(file);
  });
}
