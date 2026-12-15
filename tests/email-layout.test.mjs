import test from 'node:test';
import assert from 'node:assert/strict';
import '../apps/marketing/scripts/register-ts.mjs';
const { cleanEmailHtml, previewEmailHtml } = await import('../apps/marketing/lib/email-content.ts');
const { renderEmailHtml } = await import('../apps/marketing/lib/email-layout.ts');
const { prepareEmailMessage } = await import('../apps/marketing/lib/email-message.ts');

test('delivered email limits oversized and unsized images without stylesheet dependencies or distortion', () => {
  const html = cleanEmailHtml(
    '<p>Contenido de prueba</p><img src="cid:large.png" width="2400" height="1600" style="width:2400px!important;height:1600px;max-width:9999px"><img src="cid:no-size.png"><img src="cid:icon.png" width="48">',
  );
  const tags = [...html.matchAll(/<img\b[^>]+>/g)].map((match) => match[0]);
  assert.match(tags[0], /width="560"/);
  assert.match(tags[1], /width="560"/);
  assert.match(tags[2], /width="48"/);
  for (const tag of tags) {
    assert.match(tag, /max-width:100%/);
    assert.match(tag, /height:auto/);
    assert.doesNotMatch(tag, /\sheight=|2400|1600|9999/);
  }
  assert.equal(cleanEmailHtml(html), html);
});

test('signature image limits survive nested markup, sanitization and CID preview substitution', () => {
  const html =
    '<img src="cid:body.png"><div data-email-section="signature"><table width="1800"><tr><td><a href="https://example.test"><img src="cid:signature.png" width="1800" height="900"></a></td></tr></table><img src="cid:small.png" style="width:96px"></div><img src="cid:after.png">';
  const cleaned = cleanEmailHtml(html);
  const widths = [...cleaned.matchAll(/<img\b[^>]*\bwidth="(\d+)"/g)].map((match) =>
    Number(match[1]),
  );
  assert.deepEqual(widths, [560, 240, 96, 560]);
  assert.equal(cleanEmailHtml(cleaned), cleaned);
  const source = 'data:image/png;base64,aGVsbG8=';
  const preview = previewEmailHtml(
    cleaned,
    new Map(['body.png', 'signature.png', 'small.png', 'after.png'].map((cid) => [cid, source])),
  );
  assert.deepEqual(
    [...preview.matchAll(/<img\b[^>]*\bwidth="(\d+)"/g)].map((match) => Number(match[1])),
    widths,
  );
  assert.doesNotMatch(preview, /href=|1800|900|height="/);
  assert.equal([...preview.matchAll(/data:image\/png/g)].length, 4);
});

test('HTML imported for the separate signature composer is bounded before it is combined', () => {
  const signature = cleanEmailHtml(
    '<div><img src="cid:logo.png" style="width:2000px;height:800px"></div>',
    undefined,
    'signature',
  );
  assert.match(signature, /width="240"/);
  assert.equal(cleanEmailHtml(signature), signature);
  assert.doesNotMatch(signature, /2000|800/);
});

test('delivery uses a bounded inline email layout and keeps CID files and unsubscribe semantics', () => {
  const png = new Uint8Array([
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1,
  ]);
  const result = prepareEmailMessage({
    to: 'recipient@example.test',
    subject: 'Prueba aislada',
    text: 'Contenido de prueba sin entrega real.',
    html: '<p>Contenido de prueba</p><img src="cid:body.png" width="2048"><div data-email-section="signature"><img src="cid:logo.png"></div>',
    inlineImages: ['body.png', 'logo.png'].map((cid) => ({
      cid,
      contentType: 'image/png',
      buffer: png,
    })),
    unsubscribeUrl: 'https://marketing.example.test/baja?token=fixture&source=mail',
  });
  assert.match(result.html, /width="600" style="width:100%;max-width:600px/);
  assert.match(result.html, /font-family:Arial,sans-serif/);
  assert.match(
    result.html,
    /src="cid:body.png"[^>]*width="560"|width="560"[^>]*src="cid:body.png"/,
  );
  assert.match(
    result.html,
    /src="cid:logo.png"[^>]*width="240"|width="240"[^>]*src="cid:logo.png"/,
  );
  assert.match(result.html, /token=fixture&amp;source=mail/);
  assert.equal(result.images.length, 2);
  assert.doesNotMatch(result.html, /2048|<style|<script|https?:\/\/[^\s"]+\.png/);
  assert.throws(() =>
    prepareEmailMessage({
      to: 'recipient@example.test',
      subject: 'Prueba',
      text: 'Text',
      html: '<img src="cid:missing.png">',
    }),
  );
});

test('preview and delivery share image geometry while active content and remote images remain blocked', () => {
  const source =
    '<table width="9999" style="width:9999px"><tr><td><img src="cid:photo.png" width="1800" onerror="alert(1)"><img src="https://example.test/tracker"><script>alert(1)</script></td></tr></table>';
  const sent = renderEmailHtml(source);
  const preview = renderEmailHtml(source, {
    sources: new Map([['photo.png', 'data:image/png;base64,aGVsbG8=']]),
  });
  assert.deepEqual(
    [...sent.matchAll(/width="(\d+)"/g)].map((match) => match[1]),
    [...preview.matchAll(/width="(\d+)"/g)].map((match) => match[1]),
  );
  for (const html of [sent, preview])
    assert.doesNotMatch(html, /9999|1800|onerror|<script|tracker/);
});

test('normalizing an imported layout cannot expand content beyond the HTML limit', () => {
  assert.throws(() => cleanEmailHtml('<img src="cid:repeat.png">'.repeat(2000)), /120 KB/);
});
