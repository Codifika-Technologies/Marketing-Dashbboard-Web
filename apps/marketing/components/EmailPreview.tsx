'use client';
import { useEffect, useState } from 'react';
import { fileDataUrl, previewEmailHtml, type InlineImageSummary } from '@/lib/email-content';
import styles from './EmailComposer.module.css';

export default function EmailPreview({
  html,
  images = [],
}: {
  html: string;
  images?: readonly (Pick<InlineImageSummary, 'cid'> & { id?: string; src?: string })[];
}) {
  const [loaded, setLoaded] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const ids = images
    .filter((image) => image.id && !image.src)
    .map((image) => image.id)
    .join(',');
  useEffect(() => {
    if (!ids) return;
    const abort = new AbortController();
    let active = true;
    void Promise.all(
      ids.split(',').map(async (id) => {
        if (!/^[a-f\d-]{36}$/i.test(id)) throw new Error();
        const response = await fetch(`/api/adjuntos/${id}`, { signal: abort.signal });
        if (!response.ok) throw new Error();
        return [id, await fileDataUrl(await response.blob())] as const;
      }),
    )
      .then((entries) => {
        if (active) {
          setLoaded(Object.fromEntries(entries));
          setError('');
        }
      })
      .catch(() => {
        if (active) setError('No pudimos mostrar las imágenes. Vuelve a abrir la vista previa.');
      });
    return () => {
      active = false;
      abort.abort();
    };
  }, [ids]);
  const sources = new Map(
    images.map((image) => [image.cid, image.src || loaded[image.id || ''] || '']),
  );
  let content: string;
  try {
    content = previewEmailHtml(html, sources);
  } catch {
    return (
      <p className={styles.error} role="alert">
        El correo personalizado supera el tamaño admitido. Reduce el contenido para mostrar la vista
        previa.
      </p>
    );
  }
  const document = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><meta name="referrer" content="no-referrer"><style>body{font:15px/1.6 Arial,sans-serif;color:#15232e;background:#fff;margin:20px;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}a{color:#10394f}</style></head><body>${content}</body></html>`;
  return (
    <div className={styles.preview}>
      {error && <p role="alert">{error}</p>}
      <iframe
        title="Vista previa del contenido del correo"
        sandbox=""
        referrerPolicy="no-referrer"
        srcDoc={document}
      />
    </div>
  );
}
