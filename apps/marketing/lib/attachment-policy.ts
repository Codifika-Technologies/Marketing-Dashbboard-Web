export const attachmentLimits = {
  count: 5,
  fileBytes: 5 * 1024 * 1024,
  totalBytes: 10 * 1024 * 1024,
} as const;
export const attachmentAccept = '.jpg,.jpeg,.png,.webp,.pdf';
export type AttachmentSummary = { id: string; name: string; size: number; mime: string };
const mimeTypes: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
};
export function validateAttachment(name: string, bytes: Uint8Array, declaredType = '') {
  if (
    !name ||
    name.length > 120 ||
    /[\\/\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(name)
  )
    throw new Error('Usa un nombre de archivo válido de hasta 120 caracteres.');
  const extension = name.split('.').pop()?.toLowerCase() || '';
  const mime = mimeTypes[extension];
  if (!mime) throw new Error('Adjunta imágenes JPG, PNG, WebP o documentos PDF.');
  if (!bytes.length || bytes.length > attachmentLimits.fileBytes)
    throw new Error('Cada adjunto debe pesar entre 1 byte y 5 MB.');
  if (declaredType && declaredType !== 'application/octet-stream' && declaredType !== mime)
    throw new Error('El formato del archivo no coincide con su contenido.');
  const start = new TextDecoder('latin1').decode(bytes.subarray(0, 16));
  const png =
    extension === 'png' &&
    bytes.length >= 24 &&
    [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => bytes[i] === b) &&
    start.slice(12, 16) === 'IHDR';
  const jpeg =
    ['jpg', 'jpeg'].includes(extension) &&
    bytes.length >= 4 &&
    bytes[0] === 255 &&
    bytes[1] === 216 &&
    bytes[2] === 255 &&
    bytes.at(-2) === 255 &&
    bytes.at(-1) === 217;
  const webp =
    extension === 'webp' &&
    bytes.length >= 20 &&
    start.startsWith('RIFF') &&
    start.slice(8, 12) === 'WEBP' &&
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true) + 8 ===
      bytes.length;
  const pdf =
    extension === 'pdf' &&
    /^%PDF-(?:1\.[0-7]|2\.0)/.test(start) &&
    new TextDecoder().decode(bytes.subarray(-1024)).includes('%%EOF');
  if (!png && !jpeg && !webp && !pdf)
    throw new Error('El contenido del adjunto no corresponde a una imagen o PDF admitido.');
  return { name, size: bytes.length, mime, extension };
}
export function validateAttachmentSet(files: readonly { size: number }[]) {
  if (
    files.length > attachmentLimits.count ||
    files.reduce((sum, file) => sum + file.size, 0) > attachmentLimits.totalBytes
  )
    throw new Error('Usa hasta 5 adjuntos y un máximo de 10 MB en total.');
}
