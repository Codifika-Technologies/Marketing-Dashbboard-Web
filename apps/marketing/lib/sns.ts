import { verify, X509Certificate, type KeyObject } from 'node:crypto';
import { HttpError } from './security';

const host = 'sns.us-east-2.amazonaws.com';
const cache = new Map<string, { key: KeyObject; expires: number }>();
export type SnsNotification = {
  Type: 'Notification';
  Message: string;
  MessageId: string;
  TopicArn: string;
  Timestamp: string;
};
export type SnsConfirmation = Omit<SnsNotification, 'Type'> & {
  Type: 'SubscriptionConfirmation' | 'UnsubscribeConfirmation';
  SubscribeURL: string;
  Token: string;
};
type SnsEnvelope = SnsNotification | SnsConfirmation;

export function snsTopic() {
  const topic = process.env.SES_SNS_TOPIC_ARN || '';
  return /^arn:aws:sns:us-east-2:\d{12}:[A-Za-z0-9_-]{1,256}$/.test(topic) ? topic : null;
}

function certificateUrl(value: unknown) {
  if (typeof value !== 'string' || value.length > 300) throw new HttpError(403, 'Firma no válida.');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new HttpError(403, 'Firma no válida.');
  }
  if (
    url.protocol !== 'https:' ||
    url.hostname !== host ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/SimpleNotificationService-[A-Za-z0-9_-]+\.pem$/.test(url.pathname)
  )
    throw new HttpError(403, 'Firma no válida.');
  return url.href;
}

async function loadCertificate(url: string) {
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0')
    throw new HttpError(503, 'Verificación no disponible.');
  const cached = cache.get(url);
  if (cached && cached.expires > Date.now()) return cached.key;
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    cache: 'no-store',
  });
  if (!response.ok || !response.body) throw new Error('Certificate unavailable');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.length;
      if (size > 32768) {
        await reader.cancel();
        throw new Error('Certificate too large');
      }
      chunks.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
  const cert = new X509Certificate(Buffer.concat(chunks));
  const now = Date.now();
  if (
    Date.parse(cert.validFrom) > now ||
    Date.parse(cert.validTo) < now ||
    cert.publicKey.asymmetricKeyType !== 'rsa' ||
    (cert.publicKey.asymmetricKeyDetails?.modulusLength || 0) < 2048
  )
    throw new Error('Invalid certificate');
  if (cache.size >= 4) cache.delete(cache.keys().next().value!);
  cache.set(url, {
    key: cert.publicKey,
    expires: Math.min(now + 600000, Date.parse(cert.validTo)),
  });
  return cert.publicKey;
}

// The loader is an internal test seam. Production always obtains the key over validated AWS HTTPS.
export async function verifySns(
  input: Record<string, unknown>,
  loader = loadCertificate,
  now = Date.now(),
): Promise<SnsEnvelope> {
  const topic = snsTopic();
  if (!topic) throw new HttpError(503, 'Webhook no configurado.');
  if (
    input.TopicArn !== topic ||
    !['Notification', 'SubscriptionConfirmation', 'UnsubscribeConfirmation'].includes(
      String(input.Type),
    ) ||
    !/^[a-f0-9-]{36}$/i.test(String(input.MessageId)) ||
    typeof input.Timestamp !== 'string' ||
    typeof input.Message !== 'string' ||
    input.Message.length > 300000
  )
    throw new HttpError(403, 'Aviso no válido.');
  const time = Date.parse(input.Timestamp);
  if (!Number.isFinite(time) || time > now + 300000 || time < now - 30 * 86400000)
    throw new HttpError(403, 'Aviso no válido.');
  if (
    input.Subject !== undefined &&
    (typeof input.Subject !== 'string' || input.Subject.length > 1000)
  )
    throw new HttpError(403, 'Aviso no válido.');
  if (
    !['1', '2'].includes(String(input.SignatureVersion)) ||
    typeof input.Signature !== 'string' ||
    !/^[A-Za-z0-9+/]{80,1400}={0,2}$/.test(input.Signature)
  )
    throw new HttpError(403, 'Firma no válida.');
  const url = certificateUrl(input.SigningCertURL);
  const fields =
    input.Type === 'Notification'
      ? [
          'Message',
          'MessageId',
          ...(input.Subject !== undefined ? ['Subject'] : []),
          'Timestamp',
          'TopicArn',
          'Type',
        ]
      : ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'];
  if (
    fields.some(
      (field) => typeof input[field] !== 'string' || (input[field] as string).length > 300000,
    )
  )
    throw new HttpError(403, 'Aviso no válido.');
  const canonical = fields.map((field) => `${field}\n${input[field]}\n`).join('');
  const key = await loader(url);
  if (
    !verify(
      input.SignatureVersion === '2' ? 'RSA-SHA256' : 'RSA-SHA1',
      Buffer.from(canonical),
      key,
      Buffer.from(input.Signature, 'base64'),
    )
  )
    throw new HttpError(403, 'Firma no válida.');
  return input as SnsEnvelope;
}

// Call only after verifySns. A future operator must explicitly enable this step.
export async function confirmSnsSubscription(envelope: SnsConfirmation, transport = fetch) {
  if (process.env.SES_SNS_AUTO_CONFIRM !== 'true' || envelope.Type !== 'SubscriptionConfirmation')
    throw new HttpError(409, 'La suscripción requiere habilitación del administrador.');
  let url: URL;
  try {
    url = new URL(envelope.SubscribeURL);
  } catch {
    throw new HttpError(403, 'Confirmación no válida.');
  }
  const allowed = ['Action', 'TopicArn', 'Token', 'Version'];
  if (
    url.protocol !== 'https:' ||
    url.hostname !== host ||
    url.port ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.hash ||
    [...url.searchParams.keys()].some(
      (key) => !allowed.includes(key) || url.searchParams.getAll(key).length !== 1,
    ) ||
    url.searchParams.get('Action') !== 'ConfirmSubscription' ||
    url.searchParams.get('TopicArn') !== snsTopic() ||
    url.searchParams.get('TopicArn') !== envelope.TopicArn ||
    url.searchParams.get('Token') !== envelope.Token ||
    !envelope.Token ||
    envelope.Token.length > 4096 ||
    (url.searchParams.has('Version') && url.searchParams.get('Version') !== '2010-03-31')
  )
    throw new HttpError(403, 'Confirmación no válida.');
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0')
    throw new HttpError(503, 'Verificación no disponible.');
  const response = await transport(url.href, {
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    cache: 'no-store',
  });
  await response.body?.cancel();
  if (!response.ok) throw new HttpError(503, 'No se pudo confirmar la suscripción.');
}
