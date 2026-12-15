import { SESv2Client, SendEmailCommand, type SendEmailCommandInput } from '@aws-sdk/client-sesv2';
import { validEmail } from './email';
import { DeliveryUncertainError, prepareEmailMessage, type DeliveryMessage } from './email-message';

export type SenderAccount = { email: string; name: string };

function senderMap(domain: string) {
  try {
    const input: unknown = JSON.parse(process.env.SES_SENDER_MAP || '{}');
    if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
    const entries = Object.entries(input);
    if (entries.length > 100) return undefined;
    const map = new Map<string, string>();
    for (const [account, mailbox] of entries) {
      if (
        !validEmail(account) ||
        typeof mailbox !== 'string' ||
        !validEmail(mailbox) ||
        mailbox.split('@')[1].toLowerCase() !== domain ||
        map.has(account.toLowerCase())
      )
        return undefined;
      map.set(account.toLowerCase(), mailbox.toLowerCase());
    }
    if (new Set(map.values()).size !== map.size) return undefined;
    return map;
  } catch {
    return undefined;
  }
}

export function sesConfiguration() {
  const domain = (process.env.SES_DOMAIN || 'marketing.codifika.net').toLowerCase();
  const region = process.env.AWS_REGION || 'us-east-2';
  const feedbackEmail = process.env.SES_FEEDBACK_EMAIL || '';
  const senderMode = process.env.SES_SENDER_MODE || 'mapped';
  const configurationSet = process.env.SES_CONFIGURATION_SET || 'my-first-configuration-set';
  const senderConfigured =
    senderMode === 'account' || (senderMode === 'mapped' && Boolean(senderMap(domain)?.size));
  const configured = Boolean(
    region === 'us-east-2' &&
    domain === 'marketing.codifika.net' &&
    configurationSet === 'my-first-configuration-set' &&
    process.env.AWS_ACCESS_KEY_ID?.trim() &&
    process.env.AWS_SECRET_ACCESS_KEY?.trim() &&
    (!feedbackEmail || validEmail(feedbackEmail)) &&
    senderConfigured,
  );
  // Only non-secret status is exposed to the server-rendered dashboard.
  return {
    configured,
    enabled: configured && process.env.MARKETING_SEND_ENABLED === 'true',
    region,
    domain,
    feedbackEmail,
    senderMode,
    configurationSet,
  };
}

export function sesSender(account: SenderAccount) {
  if (
    !validEmail(account.email) ||
    /[\x00-\x1f\x7f]/.test(account.name) ||
    account.name.length > 100
  )
    return undefined;
  const config = sesConfiguration();
  const loginEmail = account.email.toLowerCase();
  const email =
    config.senderMode === 'account'
      ? loginEmail.split('@')[1] === config.domain
        ? loginEmail
        : undefined
      : config.senderMode === 'mapped'
        ? senderMap(config.domain)?.get(loginEmail)
        : undefined;
  return email ? { email, name: account.name || 'Codifika' } : undefined;
}

export function createSesClient() {
  const config = sesConfiguration();
  if (!config.configured) throw new Error('SES delivery unavailable');
  return new SESv2Client({
    region: config.region,
    endpoint: 'https://email.us-east-2.amazonaws.com',
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
      ...(process.env.AWS_SESSION_TOKEN ? { sessionToken: process.env.AWS_SESSION_TOKEN } : {}),
    },
    maxAttempts: 1,
    requestHandler: { connectionTimeout: 5000, requestTimeout: 12000 },
  });
}

export function sesEmailInput(
  message: DeliveryMessage,
  account: SenderAccount,
): SendEmailCommandInput {
  const config = sesConfiguration();
  const sender = sesSender(account);
  if (!config.configured || !sender) throw new Error('SES sender unavailable');
  const { html, images, attachments } = prepareEmailMessage(message);
  if (images.some((image) => image.cid.length > 78)) throw new Error('Invalid inline image ID');
  if (message.tag && !/^[a-zA-Z0-9_-]{1,256}$/.test(message.tag))
    throw new Error('Invalid email tag');
  if (message.recipientId && !/^[a-f0-9-]{36}$/i.test(message.recipientId))
    throw new Error('Invalid recipient tag');
  return {
    FromEmailAddress: `=?UTF-8?B?${Buffer.from(sender.name).toString('base64')}?= <${sender.email}>`,
    ReplyToAddresses: [sender.email],
    FeedbackForwardingEmailAddress: config.feedbackEmail || sender.email,
    Destination: { ToAddresses: [message.to] },
    ConfigurationSetName: config.configurationSet,
    ...(message.tag || message.recipientId
      ? {
          EmailTags: [
            ...(message.tag ? [{ Name: 'campaign', Value: message.tag }] : []),
            ...(message.recipientId ? [{ Name: 'recipient', Value: message.recipientId }] : []),
          ],
        }
      : {}),
    Content: {
      Simple: {
        Subject: { Data: message.subject, Charset: 'UTF-8' },
        Body: {
          Text: { Data: message.text, Charset: 'UTF-8' },
          ...(html ? { Html: { Data: html, Charset: 'UTF-8' } } : {}),
        },
        ...(message.unsubscribeUrl
          ? {
              Headers: [
                { Name: 'List-Unsubscribe', Value: `<${message.unsubscribeUrl}>` },
                { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
              ],
            }
          : {}),
        Attachments: [
          ...images.map((image) => ({
            FileName: image.cid,
            RawContent: image.buffer,
            ContentType: image.contentType,
            ContentId: image.cid,
            ContentDisposition: 'INLINE' as const,
            ContentTransferEncoding: 'BASE64' as const,
          })),
          ...attachments.map((file) => ({
            FileName: file.name,
            RawContent: file.buffer,
            ContentType: file.contentType,
            ContentDisposition: 'ATTACHMENT' as const,
            ContentTransferEncoding: 'BASE64' as const,
          })),
        ],
      },
    },
  };
}

export async function sendSesEmail(
  message: DeliveryMessage,
  account: SenderAccount,
  transport?: Pick<SESv2Client, 'send'>,
) {
  if (!sesConfiguration().enabled) throw new Error('SES delivery disabled');
  const input = sesEmailInput(message, account);
  const client = transport || createSesClient();
  try {
    const result = await client.send(new SendEmailCommand(input), {
      abortSignal: AbortSignal.timeout(12000),
    });
    if (!result.MessageId) throw new DeliveryUncertainError('Delivery outcome unknown');
    return result.MessageId;
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } })?.$metadata
      ?.httpStatusCode;
    if (typeof status === 'number' && status >= 400 && status < 500)
      throw new Error(`Provider rejected request (${status})`);
    // A timeout, server error or invalid success response may follow acceptance. Never retry.
    throw new DeliveryUncertainError('Delivery outcome unknown');
  } finally {
    if (!transport) (client as SESv2Client).destroy();
  }
}
