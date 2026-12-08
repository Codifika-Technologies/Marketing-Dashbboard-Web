import { parentPort, workerData } from 'node:worker_threads';
import { unzipSync } from 'fflate';
import { parseContactRows, parseContactText } from './contact-parser.mjs';
const maxText = 2000000;
try {
  const buffer = Buffer.from(workerData.bytes);
  let text = '',
    rows = [];
  if (['xlsx', 'docx'].includes(workerData.extension)) {
    let total = 0,
      count = 0;
    const entries = unzipSync(new Uint8Array(buffer), {
      filter: (entry) => {
        total += entry.originalSize;
        count++;
        if (
          total > 24000000 ||
          entry.originalSize > 8000000 ||
          count > 1500 ||
          entry.originalSize > Math.max(entry.size, 1) * 300
        )
          throw new Error('Archive exceeds limits');
        if (entry.name.includes('..') || entry.name.startsWith('/'))
          throw new Error('Unsafe archive path');
        return entry.name === '[Content_Types].xml';
      },
    });
    if (!entries['[Content_Types].xml']) throw new Error('Not an Office document');
  }
  if (['txt', 'csv'].includes(workerData.extension)) {
    if (buffer.includes(0)) throw new Error('Binary text');
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } else if (workerData.extension === 'xlsx') {
    const { default: read } = await import('read-excel-file/node');
    const sheets = await read(buffer);
    for (const sheet of sheets) {
      rows.push(...sheet.data);
      for (const row of sheet.data) {
        text += row.map((value) => String(value ?? '')).join(' ') + '\n';
        if (text.length > maxText) throw new Error('Too much text');
      }
    }
  } else if (workerData.extension === 'docx') {
    const { default: mammoth } = await import('mammoth');
    const result = await mammoth.extractRawText({ buffer });
    text = result.value;
  } else if (workerData.extension === 'pdf') {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const task = getDocument({
      data: new Uint8Array(buffer),
      isEvalSupported: false,
      disableFontFace: true,
      useSystemFonts: false,
      maxImageSize: 1,
      verbosity: 0,
    });
    try {
      const document = await task.promise;
      if (document.numPages > 100) throw new Error('Too many pages');
      for (let n = 1; n <= document.numPages; n++) {
        const page = await document.getPage(n);
        const content = await page.getTextContent();
        text += content.items.map((item) => ('str' in item ? item.str : '')).join(' ') + '\n';
        if (text.length > maxText) throw new Error('Too much text');
      }
    } finally {
      await task.destroy();
    }
  }
  if (text.length > maxText) throw new Error('Too much text');
  let result = rows.length ? parseContactRows(rows) : parseContactText(text);
  const matches =
    text.match(
      /[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+/gi,
    ) || [];
  const emails = [
    ...new Set(
      matches
        .map((email) => email.replace(/[.,;:]+$/, '').toLowerCase())
        .filter((email) => email.length <= 254),
    ),
  ];
  if (emails.length > 1000) throw new Error('Too many addresses');
  if (!result.emails.length) result = parseContactRows(emails.map((email) => [email]));
  parentPort.postMessage({
    ...result,
    ok: true,
    duplicates: Math.max(result.duplicates, matches.length - emails.length),
  });
} catch {
  parentPort.postMessage({
    ok: false,
    message:
      'No pudimos leer el documento. Usa CSV/TXT UTF-8, XLSX, DOCX o PDF con texto seleccionable; máximo 5 MB y 100 páginas.',
  });
}
