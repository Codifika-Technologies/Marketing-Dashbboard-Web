const address =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const freeMail = new Set([
  'gmail',
  'hotmail',
  'outlook',
  'live',
  'yahoo',
  'icloud',
  'aol',
  'proton',
  'protonmail',
  'example',
]);
const generic =
  /^(info|contacto|contact|ventas|sales|admin|administracion|soporte|support|hola|hello|office|facturacion|no-?reply|contacto-\d+)$/i;
const title = (text) => text.replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());
export function suggestContact(email) {
  const [local = '', domain = ''] = email.toLowerCase().split('@');
  const root = domain.split('.')[0];
  return {
    email: email.trim().toLowerCase(),
    name: generic.test(local)
      ? ''
      : title(
          local
            .replace(/[._+-]+/g, ' ')
            .replace(/\d+/g, '')
            .trim(),
        ).slice(0, 100),
    company: freeMail.has(root) ? '' : title(root.replace(/[-_]/g, ' ')).slice(0, 120),
    suggested: true,
    suggestedFields: ['name', 'company'],
  };
}
export function parseContactRows(rows) {
  const normalize = (value) =>
    String(value ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  const header = (rows[0] || []).map(normalize);
  const column = (aliases) => header.findIndex((cell) => aliases.includes(cell));
  const emailIndex = column(['email', 'e-mail', 'correo', 'correo electronico', 'email address']);
  const nameIndex = column([
    'nombre',
    'name',
    'cliente',
    'nombre de cliente',
    'nombre del cliente',
    'nombre completo',
    'contacto',
  ]);
  const companyIndex = column([
    'empresa',
    'company',
    'nombre de empresa',
    'nombre de la empresa',
    'organizacion',
  ]);
  const unique = new Map();
  let duplicates = 0,
    invalid = 0;
  for (const row of rows.slice(emailIndex >= 0 ? 1 : 0)) {
    const cells = emailIndex >= 0 ? [row[emailIndex]] : row;
    for (const cell of cells) {
      const text = String(cell ?? '').trim();
      if (!text) continue;
      const emails = text.split(/[\s,;]+/).filter(Boolean);
      for (let email of emails) {
        email = email.replace(/^.*<([^<>]+)>$/, '$1').toLowerCase();
        if (!address.test(email) || email.length > 254) {
          if (emailIndex >= 0 || email.includes('@')) invalid++;
          continue;
        }
        const inferred = suggestContact(email);
        const name =
          nameIndex >= 0
            ? String(row[nameIndex] ?? '')
                .trim()
                .slice(0, 100)
            : '';
        const company =
          companyIndex >= 0
            ? String(row[companyIndex] ?? '')
                .trim()
                .slice(0, 120)
            : '';
        const item = {
          ...inferred,
          name: name || inferred.name,
          company: company || inferred.company,
          suggested: !name || !company,
          suggestedFields: [...(!name ? ['name'] : []), ...(!company ? ['company'] : [])],
        };
        const previous = unique.get(email);
        if (previous) {
          duplicates++;
          if (name) previous.name = name;
          if (company) previous.company = company;
        } else unique.set(email, item);
        if (unique.size > 1000)
          throw new Error('Divide la lista en documentos de hasta 1,000 contactos.');
      }
    }
  }
  const contacts = [...unique.values()];
  return { contacts, emails: contacts.map((contact) => contact.email), duplicates, invalid };
}
export function parseContactText(text, structured = true) {
  if (text.length > 2000000) throw new Error('El documento contiene demasiado texto.');
  if (!structured) {
    const parts = text.split(/[,;\s]+/).filter(Boolean);
    const result = parseContactRows(parts.map((part) => [part]));
    result.invalid = parts.filter((part) => !address.test(part) || part.length > 254).length;
    return result;
  }
  const first = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0];
  const delimiter = first.includes('\t')
    ? '\t'
    : first.split(';').length > first.split(',').length
      ? ';'
      : ',';
  const rows = [];
  let row = [],
    cell = '',
    quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        cell += '"';
        index++;
      } else quoted = !quoted;
    } else if (!quoted && (char === delimiter || char === '\n')) {
      row.push(cell.replace(/\r$/, ''));
      cell = '';
      if (char === '\n') {
        rows.push(row);
        row = [];
      }
    } else cell += char;
  }
  row.push(cell.replace(/\r$/, ''));
  rows.push(row);
  return parseContactRows(rows);
}
