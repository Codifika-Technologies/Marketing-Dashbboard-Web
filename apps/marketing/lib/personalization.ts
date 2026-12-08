import { escapeEmailText } from './email-content';
export type RecipientProfile = { email: string; name: string; company: string };
const token =
  /\{\{\s*(nombre|empresa|correo)\s*\}\}|\[Nombre (?:de|del) Cliente\]|\[Nombre (?:de|de la) Empresa\]/gi;
function field(match: string, key?: string) {
  return key?.toLowerCase() || (/cliente/i.test(match) ? 'nombre' : 'empresa');
}
export function missingPersonalization(template: string, contact: RecipientProfile) {
  const missing = new Set<string>();
  template.replace(token, (match, key: string | undefined) => {
    const which = field(match, key);
    if (
      !(
        which === 'nombre' ? contact.name : which === 'empresa' ? contact.company : contact.email
      ).trim()
    )
      missing.add(which);
    return match;
  });
  return [...missing];
}
export function personalize(template: string, contact: RecipientProfile, html = false) {
  return template.replace(token, (match, key: string | undefined) => {
    const which = field(match, key);
    const value =
      which === 'nombre' ? contact.name : which === 'empresa' ? contact.company : contact.email;
    return value ? (html ? escapeEmailText(value) : value) : match;
  });
}
