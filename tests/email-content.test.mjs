import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import '../apps/marketing/scripts/register-ts.mjs';
const { cleanEmailHtml, previewEmailHtml, emailText, emailContentIds, emailContentLimits } =
  await import('../apps/marketing/lib/email-content.ts');
const { importEmail } = await import('../apps/marketing/lib/eml-import.ts');
const { sendMailgunEmail } = await import('../apps/marketing/lib/mailgun.ts');
const fixture = new Uint8Array(
  await readFile(new URL('fixtures/marketing-message.eml', import.meta.url)),
);

test('EML imports decoded HTML, recipients without duplicates, CID images and PDF without network', async () => {
  const fetch = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error('Unexpected network');
  };
  try {
    const email = await importEmail(fixture);
    assert.equal(email.subject, 'Presentación de prueba');
    assert.deepEqual(email.recipients, ['demo@example.test', 'second@example.test']);
    assert.match(email.body, /demostración/);
    assert.equal(email.files.length, 2);
    assert.equal(email.files[0].mime, 'image/png');
    assert.equal(email.files[1].mime, 'application/pdf');
    assert.deepEqual(emailContentIds(email.html), ['imagen-1.png']);
    assert.equal(email.files[0].cid, 'imagen-1.png');
    assert.equal(email.files[1].cid, undefined);
    assert.equal(email.externalImages, false);
  } finally {
    globalThis.fetch = fetch;
  }
});

test('mail HTML removes active markup, remote resources and unsafe CSS while retaining email layout', () => {
  const cleaned = cleanEmailHtml(
    '<script>alert(1)</script><svg onload="alert(1)"><a>bad</a></svg><form action="https://example.test"><input></form><table><tr><td style="color:#123456;background-image:url(https://example.test/tracker);position:fixed"><b>Hello &amp; welcome</b><img src="cid:image.png" onerror="alert(1)"><img src="https://example.test/tracker"><a href="javascript:alert(1)">Link</a></td></tr></table>',
  );
  assert.match(cleaned, /<table>/);
  assert.match(cleaned, /color:#123456/);
  assert.match(cleaned, /cid:image.png/);
  assert.doesNotMatch(
    cleaned,
    /script|onerror|onload|position|background-image|example\.test|javascript|<form|<input|<svg/,
  );
  assert.match(emailText(cleaned), /Hello & welcome/);
  const src = 'data:image/png;base64,aGVsbG8=';
  const preview = previewEmailHtml(cleaned, new Map([['image.png', src]]));
  assert.match(preview, /data:image\/png;base64,aGVsbG8=/);
  assert.doesNotMatch(preview, /href=/);
  assert.throws(() => cleanEmailHtml('a'.repeat(emailContentLimits.htmlBytes + 1)));
});

test('EML refuses malformed, oversized, unsupported or incomplete MIME without partial import', async () => {
  await assert.rejects(() => importEmail(new Uint8Array()));
  await assert.rejects(() => importEmail(new Uint8Array(emailContentLimits.emlBytes + 1)));
  await assert.rejects(() => importEmail(new TextEncoder().encode('No es un correo')));
  const source = new TextDecoder().decode(fixture);
  await assert.rejects(() =>
    importEmail(
      new TextEncoder().encode(source.replace('cid:original-image', 'cid:missing-image')),
    ),
  );
  await assert.rejects(() =>
    importEmail(new TextEncoder().encode(source.replaceAll('ejemplo.pdf', 'programa.exe'))),
  );
  const remote = await importEmail(
    new TextEncoder().encode(
      source.replace('</div>', '<img src=3D"https://example.test/tracker"></div>'),
    ),
  );
  assert.equal(remote.externalImages, true);
  assert.doesNotMatch(remote.html, /example\.test\/tracker/);
});

test('Mailgun creates HTML plus inline and ordinary attachments using configured sender, never original headers', async () => {
  const email = await importEmail(fixture),
    originalFetch = globalThis.fetch;
  const keys = ['MAILGUN_API_KEY', 'MAILGUN_DOMAIN', 'MAILGUN_FROM'];
  const original = keys.map((key) => process.env[key]);
  process.env.MAILGUN_API_KEY = randomBytes(24).toString('hex');
  process.env.MAILGUN_DOMAIN = 'marketing.example.test';
  process.env.MAILGUN_FROM = 'advisor@marketing.example.test';
  let calls = 0;
  globalThis.fetch = async (_url, options) => {
    calls++;
    const body = options.body;
    assert.equal(body.get('from'), 'Codifika <advisor@marketing.example.test>');
    assert.equal(body.get('to'), 'demo@example.test');
    assert.match(body.get('html'), /src="cid:imagen-1.png"/);
    assert.match(body.get('html'), /Dejar de recibir/);
    assert.doesNotMatch(body.get('html'), /original@example/);
    assert.equal(body.getAll('inline').length, 1);
    assert.equal(body.get('inline').name, 'imagen-1.png');
    assert.equal(body.getAll('attachment').length, 1);
    assert.equal(body.get('attachment').name, 'ejemplo.pdf');
    return Response.json({ id: 'simulated-provider-id' });
  };
  try {
    const input = {
      to: email.recipients[0],
      subject: email.subject,
      text: email.body,
      html: email.html,
      unsubscribeUrl: 'https://marketing.example.test/baja?token=fixture',
      inlineImages: email.files
        .filter((file) => file.cid)
        .map((file) => ({ cid: file.cid, contentType: file.mime, buffer: file.bytes })),
      attachments: email.files
        .filter((file) => !file.cid)
        .map((file) => ({ name: file.name, contentType: file.mime, buffer: file.bytes })),
    };
    assert.equal(await sendMailgunEmail(input), 'simulated-provider-id');
    await assert.rejects(() => sendMailgunEmail({ ...input, inlineImages: [] }));
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
    keys.forEach((key, index) => {
      if (original[index] === undefined) delete process.env[key];
      else process.env[key] = original[index];
    });
  }
});
