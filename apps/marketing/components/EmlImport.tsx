'use client';
import { useId, useState } from 'react';
import { FileUp } from 'lucide-react';
import { emailContentLimits, fileDataUrl, type EmailMessage } from '@/lib/email-content';
import styles from './EmailComposer.module.css';
export type ImportedCampaign = {
  message: EmailMessage;
  subject: string;
  recipients: string[];
  attachments: File[];
};
export default function EmlImport({
  onImport,
  disabled = false,
  onBusyChange,
}: {
  onImport: (email: ImportedCampaign) => void;
  disabled?: boolean;
  onBusyChange: (busy: boolean) => void;
}) {
  const id = useId();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [summary, setSummary] = useState('');
  return (
    <section className={styles.importer} aria-label="Importar correo guardado">
      <h3>
        <FileUp size={20} aria-hidden="true" /> Importar un correo .eml
      </h3>
      <p>
        Recupera asunto, mensaje, imágenes y adjuntos. Reemplaza el mensaje actual y copia los
        destinatarios para que puedas revisarlos.
      </p>
      <label htmlFor={id}>Seleccionar archivo .eml</label>
      <input
        id={id}
        type="file"
        accept=".eml,message/rfc822"
        disabled={disabled || busy}
        onChange={async (event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (!file) return;
          setBusy(true);
          onBusyChange(true);
          setError('');
          setSummary('');
          try {
            if (!/\.eml$/i.test(file.name) || file.size > emailContentLimits.emlBytes)
              throw new Error('Selecciona un archivo .eml de hasta 15 MB.');
            const { importEmail } = await import('@/lib/eml-import');
            const imported = await importEmail(new Uint8Array(await file.arrayBuffer()));
            const images: EmailMessage['images'] = [],
              attachments: File[] = [];
            for (const item of imported.files) {
              const content = new File([new Uint8Array(item.bytes)], item.name, {
                type: item.mime,
              });
              if (item.cid)
                images.push({ cid: item.cid, file: content, src: await fileDataUrl(content) });
              else attachments.push(content);
            }
            onImport({
              message: { body: imported.body, html: imported.html, images },
              subject: imported.subject,
              recipients: imported.recipients,
              attachments,
            });
            setSummary(
              `${imported.recipients.length} destinatarios, ${images.length} imágenes dentro del mensaje y ${attachments.length} adjuntos recuperados. Revisa los correos y su autorización antes de continuar.${imported.externalImages ? ' Se omitieron imágenes externas; puedes reemplazarlas con imágenes locales.' : ''}`,
            );
          } catch (error) {
            setError(error instanceof Error ? error.message : 'No pudimos importar el correo.');
          } finally {
            setBusy(false);
            onBusyChange(false);
          }
        }}
      />
      <small>
        Hasta 15 MB por .eml. Imágenes JPG, PNG, WebP y PDF; hasta 5 archivos y 10 MB entre imágenes
        incrustadas y adjuntos. Se usará el remitente verificado del portal.
      </small>
      {busy && <p role="status">Recuperando el correo…</p>}
      {summary && <p role="status">{summary}</p>}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
    </section>
  );
}
