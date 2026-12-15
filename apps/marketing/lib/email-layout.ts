import {
  cleanEmailHtml,
  emailLayoutLimits,
  escapeEmailText,
  previewEmailHtml,
} from './email-content';

/** Inline styles and an HTML width fallback must travel with the actual email. */
export function renderEmailHtml(
  html: string,
  options: { sources?: ReadonlyMap<string, string>; unsubscribeUrl?: string } = {},
) {
  const content = options.sources ? previewEmailHtml(html, options.sources) : cleanEmailHtml(html);
  const footer = options.unsubscribeUrl
    ? `<p style="margin:24px 0 0;font-size:12px;line-height:18px;color:#526078">Codifika Technologies<br><a href="${escapeEmailText(options.unsubscribeUrl)}" style="color:#245d80">Dejar de recibir estas comunicaciones</a></p>`
    : '';
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="${emailLayoutLimits.messageWidth}" style="width:100%;max-width:${emailLayoutLimits.messageWidth}px;border-collapse:collapse;table-layout:fixed"><tbody><tr><td style="padding:20px;font-family:Arial,sans-serif;font-size:15px;line-height:24px;color:#15232e;overflow-wrap:anywhere;word-break:break-word">${content}${footer}</td></tr></tbody></table>`;
}
