import { chromium } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import '../apps/marketing/scripts/register-ts.mjs';
const { renderEmailHtml } = await import('../apps/marketing/lib/email-layout.ts');
const output = path.resolve('docs/qa/marketing/email-layout-local-20261214');
await mkdir(output, { recursive: true });
const report = {
  localOnly: true,
  realEmailsSent: 0,
  productionChanged: false,
  externalRequests: [],
  errors: [],
  views: [],
};
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('pageerror', (error) => report.errors.push(error.message));
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname.endsWith('kaspersky-labs.com'))
      return route.fulfill({ status: 200, body: '' });
    if (['https:', 'http:'].includes(url.protocol)) {
      report.externalRequests.push(url.origin + url.pathname);
      return route.abort();
    }
    return route.continue();
  });
  const sources = await page.evaluate(() => {
    function graphic(width, height, label, color) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      context.fillStyle = color;
      context.fillRect(0, 0, width, height);
      context.fillStyle = '#fff';
      context.font = `${Math.floor(width / 17)}px Arial`;
      context.fillText(label, width / 15, height / 2);
      return canvas.toDataURL('image/png');
    }
    return [
      graphic(2400, 1200, 'Contenido ficticio de QA', '#245d80'),
      graphic(1600, 600, 'Firma de prueba', '#234856'),
    ];
  });
  const source =
    '<p>Hola, este es un mensaje ficticio para comprobar las proporciones del correo.</p>' +
    '<p><img src="cid:body.png" width="2400" height="1200" alt="Ilustración ficticia de prueba"></p>' +
    '<p>El mensaje conserva un ancho de lectura cómodo en escritorio y se adapta al teléfono.</p>' +
    '<hr><div data-email-section="signature"><p>Asesor de prueba<br>Firma ficticia para QA</p>' +
    '<img src="cid:signature.png" width="1600" height="600" alt="Firma gráfica ficticia"></div>';
  const sent = renderEmailHtml(source, {
    unsubscribeUrl: 'https://marketing.example.test/baja?token=fixture',
  });
  await writeFile(path.join(output, 'email-fixture.html'), sent);
  const preview = renderEmailHtml(source, {
    sources: new Map([
      ['body.png', sources[0]],
      ['signature.png', sources[1]],
    ]),
  });
  const delivered = sent
    .replaceAll('cid:body.png', sources[0])
    .replaceAll('cid:signature.png', sources[1]);
  for (const width of [360, 390, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 1000 });
    let deliveryDimensions;
    for (const [mode, content] of [
      ['delivery', delivered],
      ['preview', preview],
    ]) {
      await page.setContent(
        `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Prueba local del formato del correo</title></head><body style="margin:0">${content}</body></html>`,
      );
      await page
        .locator('img')
        .evaluateAll((images) => Promise.all(images.map((image) => image.decode())));
      const dimensions = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth > innerWidth,
        container: document.querySelector('table').getBoundingClientRect().width,
        images: [...document.images].map((image) => ({
          width: image.getBoundingClientRect().width,
          height: image.getBoundingClientRect().height,
        })),
      }));
      assert.equal(dimensions.overflow, false);
      assert.ok(dimensions.container <= Math.min(600, width));
      assert.ok(dimensions.images[0].width <= 560 && dimensions.images[0].width <= width - 40);
      assert.ok(dimensions.images[1].width <= 240);
      assert.ok(Math.abs(dimensions.images[0].width / dimensions.images[0].height - 2) < 0.01);
      assert.ok(
        Math.abs(dimensions.images[1].width / dimensions.images[1].height - 1600 / 600) < 0.01,
      );
      if (mode === 'delivery') {
        deliveryDimensions = dimensions;
        const accessibility = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
          .analyze();
        report.views.push({
          width,
          ...dimensions,
          violations: accessibility.violations.map((item) => item.id),
        });
        assert.equal(accessibility.violations.length, 0);
        await page.screenshot({ path: path.join(output, `email-${width}.png`), fullPage: true });
      } else assert.deepEqual(dimensions.images, deliveryDimensions.images);
    }
  }
  assert.equal(report.externalRequests.length, 0);
  assert.equal(report.errors.length, 0);
  report.limitations =
    'Chromium rendering of the actual HTML and shared preview; real Gmail/Outlook mailbox rendering requires a later authorized deployment and test.';
  await writeFile(path.join(output, 'visual-validation.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally {
  await browser.close();
}
