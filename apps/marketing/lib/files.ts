import { Worker } from 'node:worker_threads';
import { randomUUID } from 'node:crypto';
import { writeFile, readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { privateDirectory } from './storage';
import { businessDatabase, owned, audit } from './business';
import type { Actor } from './auth';
import { HttpError } from './security';
import type { ContactImport } from './contact-parser.mjs';
const extensions = ['csv', 'txt', 'xlsx', 'docx', 'pdf'];
export function validateFile(name: string, buffer: Buffer) {
  const extension = name.split('.').pop()?.toLowerCase() || '';
  if (!extensions.includes(extension))
    throw new HttpError(400, 'Formatos admitidos: CSV, TXT, Excel XLSX, Word DOCX y PDF.');
  if (buffer.length === 0 || buffer.length > 5 * 1024 * 1024)
    throw new HttpError(413, 'El límite por archivo es de 5 MB.');
  if (extension === 'pdf' && !buffer.subarray(0, 8).toString().startsWith('%PDF-'))
    throw new HttpError(400, 'El archivo no es un PDF válido.');
  if (['xlsx', 'docx'].includes(extension) && !buffer.subarray(0, 2).equals(Buffer.from('PK')))
    throw new HttpError(400, 'El archivo no es un documento Office válido.');
  return extension;
}
async function filePath(id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new HttpError(404, 'Archivo no encontrado.');
  const directory = path.join(privateDirectory(), 'uploads');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  return path.join(directory, id);
}
export async function saveFile(actor: Actor, name: string, buffer: Buffer) {
  const extension = validateFile(name, buffer);
  const id = randomUUID();
  const safeName =
    name
      .split(/[\\/]/)
      .pop()!
      .replace(/[\x00-\x1f\x7f]/g, '')
      .slice(0, 160) || `documento.${extension}`;
  await writeFile(await filePath(id), buffer, { flag: 'wx', mode: 0o600 });
  businessDatabase()
    .prepare('INSERT INTO marketing_files VALUES(?,?,?,?,?,?)')
    .run(id, actor.userId, safeName, buffer.length, extension, new Date().toISOString());
  audit(actor, 'file.uploaded', id);
  return { id, name: safeName, extension };
}
export async function readOwnedFile(actor: Actor, id: string) {
  const row = owned(actor, 'marketing_files', id) as
    { name: string; extension: string } | undefined;
  if (!row) throw new HttpError(404, 'Archivo no encontrado.');
  return { ...row, buffer: await readFile(await filePath(id)) };
}
export async function extractEmails(buffer: Buffer, extension: string): Promise<ContactImport> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(process.cwd(), 'lib/import-worker.mjs'), {
      workerData: { bytes: buffer, extension },
      resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 32, stackSizeMb: 8 },
    });
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(
        new HttpError(
          422,
          'El archivo tarda demasiado en procesarse. Divídelo en documentos más pequeños.',
        ),
      );
    }, 10000);
    worker.once('message', (result: ContactImport & { ok: boolean; message: string }) => {
      clearTimeout(timer);
      void worker.terminate();
      if (result.ok)
        resolve({
          emails: result.emails,
          contacts: result.contacts,
          duplicates: result.duplicates,
          invalid: result.invalid,
        });
      else reject(new HttpError(422, result.message));
    });
    worker.once('error', () => {
      clearTimeout(timer);
      reject(new HttpError(422, 'No pudimos procesar ese documento.'));
    });
    worker.once('exit', (code) => {
      clearTimeout(timer);
      if (code !== 0)
        reject(new HttpError(422, 'El documento superó los límites de procesamiento.'));
    });
  });
}
