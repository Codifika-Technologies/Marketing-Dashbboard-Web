import { sesConfiguration, sesSender } from './ses';
import { snsTopic } from './sns';
import { deliveryPolicy } from './delivery-budget';
import { assertNotPublic } from './storage';
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Local configuration only: no AWS calls, database access or operational approval.
export function sesReadiness(account?: string) {
  const config = sesConfiguration();
  const provider = process.env.MARKETING_EMAIL_PROVIDER || 'mailgun';
  const configured = provider === 'ses' && config.configured;
  const policy = deliveryPolicy();
  const topic = snsTopic();
  const expectedTopic =
    topic === 'arn:aws:sns:us-east-2:728183966673:codifika-marketing-ses-events';
  let privateStorageConfigured = false;
  const appDirectory = fileURLToPath(new URL('../', import.meta.url));
  const publicPaths = [
    path.join(appDirectory, 'public'),
    path.resolve(appDirectory, '../../public'),
  ];
  try {
    privateStorageConfigured = ['MARKETING_DATA_DIR', 'CODIFIKA_DATA_DIR'].every((name) => {
      const directory = process.env[name];
      if (!directory || !path.isAbsolute(directory)) return false;
      assertNotPublic(directory, publicPaths);
      if (existsSync(directory)) assertNotPublic(realpathSync(directory), publicPaths);
      return true;
    });
  } catch {
    /* Report invalid storage without creating files or disclosing private paths. */
  }
  let publicWebhookOrigin = false;
  try {
    const origin = new URL(process.env.MARKETING_ORIGIN || '');
    publicWebhookOrigin =
      origin.origin === 'https://marketing.codifika.net' &&
      origin.pathname === '/' &&
      !origin.username &&
      !origin.password &&
      !origin.search &&
      !origin.hash;
  } catch {
    /* An unset/local origin is expected while preparing the integration. */
  }
  const accountMapped =
    account === undefined ? null : !!sesSender({ email: account, name: 'Comprobación local' });
  const blockers = [
    ...(!configured ? ['transport_configuration'] : []),
    ...(!policy ? ['invalid_delivery_limits'] : []),
    ...(!topic
      ? ['sns_topic_not_configured']
      : !expectedTopic
        ? ['sns_topic_differs_from_prepared_stack']
        : []),
    ...(!publicWebhookOrigin ? ['public_webhook_origin_not_configured'] : []),
    ...(!privateStorageConfigured ? ['private_storage_not_configured'] : []),
    ...(process.env.MARKETING_LOCAL_MODE === 'true' ? ['local_mode_enabled'] : []),
    ...((process.env.MARKETING_AUTH_SECRET?.length || 0) < 32
      ? ['auth_secret_not_configured']
      : []),
    ...(process.env.SES_SNS_AUTO_CONFIRM &&
    !['false', 'true'].includes(process.env.SES_SNS_AUTO_CONFIRM)
      ? ['invalid_sns_confirmation_mode']
      : []),
    ...(process.env.SES_SNS_AUTO_CONFIRM === 'true' ? ['sns_confirmation_still_enabled'] : []),
    ...(accountMapped === false ? ['sender_not_authorized'] : []),
  ];
  return {
    provider: ['ses', 'mailgun'].includes(provider) ? provider : 'invalid',
    region: config.region === 'us-east-2' ? config.region : 'invalid',
    senderMode: ['account', 'mapped'].includes(config.senderMode) ? config.senderMode : 'invalid',
    configurationSet:
      config.configurationSet === 'my-first-configuration-set'
        ? config.configurationSet
        : 'invalid',
    configured,
    campaignsEnabled: configured && config.enabled,
    accountMapped,
    limits: policy,
    snsTopicConfigured: !!topic,
    snsTopicMatchesPreparedStack: expectedTopic,
    publicWebhookOrigin,
    privateStorageConfigured,
    localConfigurationComplete: blockers.length === 0,
    blockers,
    cloudVerification: 'not_performed',
    serverRecovery: 'not_verified',
    authorizesSending: false,
    sendsEmail: false,
    contactsAws: false,
  };
}
