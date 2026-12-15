'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { ImagePlus, X } from 'lucide-react';
import { validateAttachment, validateAttachmentSet } from '@/lib/attachment-policy';
import {
  cleanEmailHtml,
  emailText,
  emailContentIds,
  textEmailHtml,
  previewEmailHtml,
  fileDataUrl,
  emailLayoutLimits,
  type EmailMessage,
} from '@/lib/email-content';
import styles from './EmailComposer.module.css';

export default function MessageComposer({
  value,
  onChange,
  attachments = [],
  label = 'Mensaje',
  disabled = false,
  onBusyChange,
  required = true,
  documentNames = [],
  variables = false,
  section = 'message',
}: {
  value: EmailMessage;
  onChange: (message: EmailMessage) => void;
  attachments?: File[];
  label?: string;
  disabled?: boolean;
  onBusyChange: (busy: boolean) => void;
  required?: boolean;
  documentNames?: string[];
  variables?: boolean;
  section?: 'message' | 'signature';
}) {
  const id = useId(),
    editor = useRef<HTMLDivElement>(null),
    plain = useRef<HTMLTextAreaElement>(null),
    selection = useRef<Range | null>(null);
  const [error, setError] = useState(''),
    [checking, setChecking] = useState(false);
  useEffect(() => {
    const element = editor.current;
    if (element && element.dataset.value !== value.html) {
      element.innerHTML = previewEmailHtml(
        value.html,
        new Map(value.images.map((image) => [image.cid, image.src])),
        true,
      );
      element.dataset.value = value.html;
    }
  }, [value.html, value.images]);
  function rememberSelection() {
    const range = window.getSelection()?.rangeCount ? window.getSelection()!.getRangeAt(0) : null;
    if (range && editor.current?.contains(range.commonAncestorContainer))
      selection.current = range.cloneRange();
  }
  function serialize(images = value.images) {
    if (!editor.current) return;
    const clone = editor.current.cloneNode(true) as HTMLElement;
    for (const image of clone.querySelectorAll('img')) {
      image.setAttribute('src', `cid:${image.dataset.cid || ''}`);
      image.removeAttribute('data-cid');
    }
    try {
      const html = cleanEmailHtml(clone.innerHTML, undefined, section);
      editor.current.dataset.value = html;
      const used = emailContentIds(html);
      onChange({
        html,
        body: emailText(html),
        images: images.filter((image) => used.includes(image.cid)),
      });
      setError('');
    } catch (error) {
      setError((error as Error).message);
    }
  }
  function insertText(text: string) {
    if (value.html && editor.current) {
      const range = selection.current;
      const node = document.createTextNode(text);
      if (range && editor.current.contains(range.commonAncestorContainer)) {
        range.deleteContents();
        range.insertNode(node);
        range.setStartAfter(node);
        range.collapse(true);
      } else editor.current.append(node);
      serialize();
      editor.current.focus();
    } else {
      const start = plain.current?.selectionStart ?? value.body.length;
      const end = plain.current?.selectionEnd ?? start;
      onChange({ ...value, body: value.body.slice(0, start) + text + value.body.slice(end) });
      requestAnimationFrame(() => {
        plain.current?.focus();
        plain.current?.setSelectionRange(start + text.length, start + text.length);
      });
    }
  }
  function format(tag: 'strong' | 'ul') {
    if (value.html && editor.current) {
      const range = selection.current;
      if (!range || !editor.current.contains(range.commonAncestorContainer)) return;
      const element = document.createElement(tag);
      const container = tag === 'ul' ? document.createElement('li') : element;
      container.append(range.extractContents());
      if (!container.textContent)
        container.textContent = tag === 'ul' ? 'Beneficio' : 'Texto destacado';
      if (container !== element) element.append(container);
      range.insertNode(element);
      range.selectNodeContents(container);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
      serialize();
      editor.current.focus();
      rememberSelection();
    } else {
      const start = plain.current?.selectionStart ?? value.body.length;
      const end = plain.current?.selectionEnd ?? start;
      const selected =
        value.body.slice(start, end) || (tag === 'ul' ? 'Beneficio' : 'Texto destacado');
      const formatted =
        tag === 'ul'
          ? `<ul><li>${textEmailHtml(selected)}</li></ul>`
          : `<p><strong>${selected.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)}</strong></p>`;
      const html = cleanEmailHtml(
        textEmailHtml(value.body.slice(0, start)) +
          formatted +
          textEmailHtml(value.body.slice(end)),
      );
      onChange({ ...value, html, body: emailText(html) });
    }
  }
  return (
    <div className={styles.composer}>
      <label htmlFor={id}>{label}</label>
      {variables && (
        <div className={styles.tools} aria-label={`Personalizar ${label}`}>
          <small>Insertar en el cursor:</small>
          <button
            type="button"
            disabled={disabled || checking}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => format('strong')}
          >
            Negrita
          </button>
          <button
            type="button"
            disabled={disabled || checking}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => format('ul')}
          >
            Lista
          </button>
          {['nombre', 'empresa', 'correo'].map((key) => (
            <button
              key={key}
              type="button"
              disabled={disabled || checking}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => insertText(`{{${key}}}`)}
            >{`+ ${key}`}</button>
          ))}
          {documentNames.map((name) => (
            <button
              key={name}
              type="button"
              disabled={disabled || checking}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => insertText(`\nDocumento adjunto: ${name}\n`)}
            >
              + Referencia a {name}
            </button>
          ))}
        </div>
      )}
      {value.html ? (
        <>
          <input type="hidden" name="body" value={value.body} />
          <div
            id={id}
            ref={editor}
            role="textbox"
            aria-label={label}
            aria-multiline="true"
            aria-describedby={`${id}-hint`}
            aria-disabled={disabled || checking}
            contentEditable={!disabled && !checking}
            suppressContentEditableWarning
            className={styles.editor}
            onInput={() => {
              serialize();
              rememberSelection();
            }}
            onKeyUp={rememberSelection}
            onMouseUp={rememberSelection}
            onBlur={rememberSelection}
            onClick={(event) => {
              if ((event.target as HTMLElement).closest('a')) event.preventDefault();
            }}
            onDrop={(event) => event.preventDefault()}
            onPaste={(event) => {
              event.preventDefault();
              const text = event.clipboardData.getData('text/plain');
              const range = window.getSelection()?.rangeCount
                ? window.getSelection()!.getRangeAt(0)
                : null;
              if (!range || !editor.current?.contains(range.commonAncestorContainer)) return;
              range.deleteContents();
              const node = document.createTextNode(text);
              range.insertNode(node);
              range.setStartAfter(node);
              range.collapse(true);
              serialize();
              rememberSelection();
            }}
          />
        </>
      ) : (
        <textarea
          id={id}
          name="body"
          ref={plain}
          rows={7}
          required={required}
          minLength={required ? 20 : undefined}
          maxLength={20000}
          value={value.body}
          disabled={disabled || checking}
          onChange={(event) => onChange({ ...value, body: event.target.value })}
          placeholder="Hola, queremos compartir contigo…"
          aria-describedby={`${id}-hint`}
        />
      )}
      <p id={`${id}-hint`} className={styles.hint}>
        Coloca el cursor para insertar texto, variables o imágenes. Los PDF se envían adjuntos;
        puedes colocar su referencia dentro del texto.
        {section === 'signature'
          ? ' Las imágenes de la firma se muestran hasta 240 px de ancho.'
          : ' Las imágenes se ajustan al correo, hasta 560 px de ancho.'}
      </p>
      <label className={styles.imagePicker}>
        <ImagePlus size={18} aria-hidden="true" /> Insertar imagen en {label.toLowerCase()}
        <input
          type="file"
          accept=".jpg,.jpeg,.png,.webp"
          disabled={disabled || checking}
          aria-label={`Insertar imagen en ${label.toLowerCase()}`}
          onChange={async (event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (!file) return;
            setChecking(true);
            onBusyChange(true);
            setError('');
            try {
              validateAttachmentSet([
                ...attachments,
                ...value.images.map((image) => image.file),
                file,
              ]);
              const info = validateAttachment(
                file.name,
                new Uint8Array(await file.arrayBuffer()),
                file.type,
              );
              if (!info.mime.startsWith('image/'))
                throw new Error('Selecciona una imagen JPG, PNG o WebP.');
              const content =
                file.type === info.mime ? file : new File([file], file.name, { type: info.mime });
              const image = {
                cid: `imagen-${crypto.randomUUID()}.${info.extension}`,
                file: content,
                src: await fileDataUrl(content),
              };
              const images = [...value.images, image];
              const measured = new Image();
              measured.src = image.src;
              await measured.decode();
              const width = Math.min(
                measured.naturalWidth,
                section === 'signature'
                  ? emailLayoutLimits.signatureImageWidth
                  : emailLayoutLimits.imageWidth,
              );
              if (!width) throw new Error('No pudimos leer las dimensiones de la imagen.');
              if (value.html && editor.current) {
                const range = selection.current;
                const element = document.createElement('img');
                element.src = image.src;
                element.alt = file.name;
                element.dataset.cid = image.cid;
                element.width = width;
                if (range && editor.current.contains(range.commonAncestorContainer)) {
                  range.deleteContents();
                  range.insertNode(element);
                  range.setStartAfter(element);
                  range.collapse(true);
                } else editor.current.append(element);
                serialize(images);
              } else {
                const cursor = plain.current?.selectionStart ?? value.body.length;
                const html =
                  textEmailHtml(value.body.slice(0, cursor)) +
                  `<p><img src="cid:${image.cid}" width="${width}" alt="Imagen del mensaje"></p>` +
                  textEmailHtml(value.body.slice(cursor));
                onChange({
                  html: cleanEmailHtml(html, undefined, section),
                  body: emailText(html),
                  images,
                });
              }
            } catch (error) {
              setError((error as Error).message);
            } finally {
              setChecking(false);
              onBusyChange(false);
            }
          }}
        />
      </label>
      {checking && <p role="status">Preparando imagen…</p>}
      {value.images.length > 0 && (
        <ul className={styles.images} aria-label="Imágenes dentro del mensaje">
          {value.images.map((image) => (
            <li key={image.cid}>
              <span>{image.file.name}</span>
              <button
                type="button"
                disabled={disabled || checking}
                aria-label={`Quitar imagen ${image.file.name}`}
                onClick={() => {
                  const images = value.images.filter((item) => item.cid !== image.cid),
                    map = new Map(images.map((item) => [item.cid, item.cid]));
                  const html = cleanEmailHtml(value.html, map);
                  onChange({ html, body: emailText(html), images });
                }}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
    </div>
  );
}
