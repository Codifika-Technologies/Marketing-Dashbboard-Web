import test from 'node:test';
import assert from 'node:assert/strict';
import '../apps/marketing/scripts/register-ts.mjs';
import { parseContactText, suggestContact } from '../apps/marketing/lib/contact-parser.mjs';
const { missingPersonalization, personalize } =
  await import('../apps/marketing/lib/personalization.ts');
test('manual addresses accept commas and semicolons, exclude invalid items and normalize duplicates', () => {
  const result = parseContactText(
    'ana@empresa.test; ANA@empresa.test,ventas@gmail.com\ninvalido',
    false,
  );
  assert.deepEqual(result.emails, ['ana@empresa.test', 'ventas@gmail.com']);
  assert.equal(result.duplicates, 1);
  assert.equal(result.invalid, 1);
  assert.equal(result.contacts[0].name, 'Ana');
  assert.equal(result.contacts[0].company, 'Empresa');
  assert.deepEqual(suggestContact('ventas@gmail.com'), {
    email: 'ventas@gmail.com',
    name: '',
    company: '',
    suggested: true,
    suggestedFields: ['name', 'company'],
  });
});
test('CSV preserves named columns, quoted separators, Unicode and document metadata over email guesses', () => {
  const result = parseContactText(
    'Correo;Nombre;Empresa\r\nana@empresa.test;"Ana María";"Empresa; Norte"\r\nana@empresa.test;Ana;Empresa\r\njuan@otra.test;Juan;Otra\r\nincorrecto;Inválido;Fuera',
  );
  assert.equal(result.contacts.length, 2);
  assert.equal(result.duplicates, 1);
  assert.equal(result.invalid, 1);
  assert.equal(result.contacts[1].name, 'Juan');
  assert.equal(result.contacts[1].company, 'Otra');
  assert.equal(result.contacts[0].suggested, false);
  assert.equal(
    parseContactText('email,name,company\na@dominio.test,"Ana, María",Empresa').contacts[0].name,
    'Ana, María',
  );
});
test('personalization supports reference labels, escapes markup, and reports missing fields without inventing identities', () => {
  const contact = { name: 'Ana <script>', company: 'Norte & Sur', email: 'ana@example.test' };
  assert.equal(
    personalize('Hola [Nombre de Cliente], {{empresa}} / {{correo}}', contact),
    'Hola Ana <script>, Norte & Sur / ana@example.test',
  );
  assert.equal(
    personalize('<p>{{nombre}} [Nombre de Empresa]</p>', contact, true),
    '<p>Ana &lt;script&gt; Norte &amp; Sur</p>',
  );
  assert.deepEqual(
    missingPersonalization('{{nombre}} [Nombre de Empresa]', { ...contact, name: '', company: '' }),
    ['nombre', 'empresa'],
  );
  assert.equal(personalize('{{nombre}}', { ...contact, name: '' }), '{{nombre}}');
});
