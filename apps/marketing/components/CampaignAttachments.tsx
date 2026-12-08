'use client';
import { useId, useState } from 'react';
import { Paperclip, FileText, Image as ImageIcon, X } from 'lucide-react';
import {
  attachmentAccept,
  attachmentLimits,
  validateAttachment,
  validateAttachmentSet,
  type AttachmentSummary,
} from '@/lib/attachment-policy';
import styles from './CampaignAttachments.module.css';
const size = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
export function AttachmentList({
  files,
}: {
  files: readonly Pick<AttachmentSummary, 'name' | 'size' | 'mime'>[];
}) {
  if (!files.length) return null;
  return (
    <div className={styles.summary}>
      <h3>Adjuntos ({files.length})</h3>
      <ul>
        {files.map((file, i) => (
          <li key={`${file.name}-${i}`}>
            {file.mime.startsWith('image/') ? (
              <ImageIcon size={20} aria-hidden="true" />
            ) : (
              <FileText size={20} aria-hidden="true" />
            )}
            <span>
              {file.name}
              <small>
                {file.mime.startsWith('image/') ? 'Imagen' : 'PDF'} · {size(file.size)}
              </small>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
export default function CampaignAttachments({
  files,
  onChange,
  onBusyChange,
  disabled = false,
  otherFiles = [],
}: {
  files: File[];
  onChange: (files: File[]) => void;
  onBusyChange: (busy: boolean) => void;
  disabled?: boolean;
  otherFiles?: File[];
}) {
  const id = useId();
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  return (
    <div className={styles.picker}>
      <label htmlFor={id}>
        <Paperclip size={18} aria-hidden="true" /> Adjuntar imágenes o PDF
      </label>
      <p id={`${id}-hint`}>
        JPG, PNG, WebP y PDF. Hasta 5 archivos, 5 MB por archivo y 10 MB en total. Se enviarán como
        adjuntos.
      </p>
      <input
        id={id}
        type="file"
        accept={attachmentAccept}
        multiple
        disabled={disabled || checking}
        aria-describedby={`${id}-hint`}
        onChange={async (event) => {
          const input = event.currentTarget;
          const selected = Array.from(input.files || []);
          input.value = '';
          if (!selected.length) return;
          setChecking(true);
          onBusyChange(true);
          setError('');
          try {
            const next = [...files, ...selected];
            validateAttachmentSet([...next, ...otherFiles]);
            if (selected.some((file) => file.size > attachmentLimits.fileBytes))
              throw new Error('Cada adjunto admite un máximo de 5 MB.');
            for (const file of selected)
              validateAttachment(file.name, new Uint8Array(await file.arrayBuffer()), file.type);
            onChange(next);
          } catch (error) {
            setError(error instanceof Error ? error.message : 'No pudimos revisar los adjuntos.');
          } finally {
            setChecking(false);
            onBusyChange(false);
          }
        }}
      />
      {checking && <p role="status">Revisando adjuntos…</p>}
      {files.length > 0 && (
        <ul className={styles.selected}>
          {files.map((file, i) => (
            <li key={`${file.name}-${file.lastModified}-${i}`}>
              <FileText size={18} aria-hidden="true" />
              <span>
                {file.name}
                <small>{size(file.size)}</small>
              </span>
              <button
                type="button"
                disabled={disabled || checking}
                aria-label={`Quitar ${file.name}`}
                onClick={() => {
                  onChange(files.filter((_, index) => index !== i));
                  setError('');
                }}
              >
                <X size={17} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
