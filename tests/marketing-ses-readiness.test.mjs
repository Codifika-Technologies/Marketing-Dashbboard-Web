import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, existsSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import '../apps/marketing/scripts/register-ts.mjs';
const { sesReadiness } = await import('../apps/marketing/lib/ses-readiness.ts');
const template = JSON.parse(readFileSync('docs/aws/marketing-ses-feedback-stack.json', 'utf8'));
const directory = mkdtempSync(path.join(tmpdir(), 'codifika-ses-preflight-'));

function configure() {
  Object.assign(process.env, {
    MARKETING_EMAIL_PROVIDER: 'ses',
    AWS_REGION: 'us-east-2',
    SES_DOMAIN: 'marketing.codifika.net',
    AWS_ACCESS_KEY_ID: randomBytes(16).toString('hex'),
    AWS_SECRET_ACCESS_KEY: randomBytes(30).toString('base64'),
    AWS_SESSION_TOKEN: '',
    SES_SENDER_MODE: 'account',
    SES_FEEDBACK_EMAIL: '',
    SES_CONFIGURATION_SET: 'my-first-configuration-set',
    MARKETING_SEND_ENABLED: 'false',
    MARKETING_ORIGIN: 'https://marketing.codifika.net',
    MARKETING_LOCAL_MODE: 'false',
    MARKETING_AUTH_SECRET: randomBytes(48).toString('base64url'),
    MARKETING_DATA_DIR: path.join(directory, 'auth'),
    CODIFIKA_DATA_DIR: path.join(directory, 'business'),
    MARKETING_ADVISOR_DAILY_LIMIT: '300',
    MARKETING_GLOBAL_DAILY_LIMIT: '3000',
    MARKETING_SEND_RATE_PER_SECOND: '1',
    SES_SNS_TOPIC_ARN: 'arn:aws:sns:us-east-2:728183966673:codifika-marketing-ses-events',
    SES_SNS_AUTO_CONFIRM: 'false',
  });
}

test('readiness reports local parameters without equating them to cloud or server verification', () => {
  configure();
  const report = sesReadiness('advisor@marketing.codifika.net');
  assert.equal(report.localConfigurationComplete, true);
  assert.equal(report.campaignsEnabled, false);
  assert.equal(report.accountMapped, true);
  assert.equal(report.cloudVerification, 'not_performed');
  assert.equal(report.serverRecovery, 'not_verified');
  assert.equal(report.authorizesSending, false);
  assert.equal(report.contactsAws, false);
  assert.equal(existsSync(process.env.MARKETING_DATA_DIR), false);
  assert.equal(existsSync(process.env.CODIFIKA_DATA_DIR), false);
  for (const secret of [
    process.env.AWS_ACCESS_KEY_ID,
    process.env.AWS_SECRET_ACCESS_KEY,
    process.env.MARKETING_AUTH_SECRET,
  ])
    assert.ok(!JSON.stringify(report).includes(secret));
});

test('readiness identifies missing SNS, unsafe storage, non-public origins and misaligned topic or sender', () => {
  configure();
  const cases = [
    ['SES_SNS_TOPIC_ARN', '', 'sns_topic_not_configured'],
    [
      'SES_SNS_TOPIC_ARN',
      'arn:aws:sns:us-east-2:111111111111:codifika-marketing-ses-events',
      'sns_topic_differs_from_prepared_stack',
    ],
    ['MARKETING_DATA_DIR', path.resolve('public/private'), 'private_storage_not_configured'],
    [
      'MARKETING_DATA_DIR',
      path.resolve('apps/marketing/public/private'),
      'private_storage_not_configured',
    ],
    ['CODIFIKA_DATA_DIR', '', 'private_storage_not_configured'],
    ['MARKETING_ORIGIN', 'http://127.0.0.1:3004', 'public_webhook_origin_not_configured'],
    [
      'MARKETING_ORIGIN',
      'https://marketing.codifika.net.attacker.test',
      'public_webhook_origin_not_configured',
    ],
    [
      'MARKETING_ORIGIN',
      'https://account:credential@marketing.codifika.net',
      'public_webhook_origin_not_configured',
    ],
    ['MARKETING_LOCAL_MODE', 'true', 'local_mode_enabled'],
    ['MARKETING_AUTH_SECRET', '', 'auth_secret_not_configured'],
    ['SES_CONFIGURATION_SET', 'unapproved', 'transport_configuration'],
    ['SES_SNS_AUTO_CONFIRM', 'true', 'sns_confirmation_still_enabled'],
    ['SES_SNS_AUTO_CONFIRM', 'yes', 'invalid_sns_confirmation_mode'],
    ['MARKETING_GLOBAL_DAILY_LIMIT', '50001', 'invalid_delivery_limits'],
  ];
  for (const [key, value, blocker] of cases) {
    const saved = process.env[key];
    process.env[key] = value;
    const report = sesReadiness();
    assert.equal(report.localConfigurationComplete, false, key);
    assert.ok(report.blockers.includes(blocker), key);
    process.env[key] = saved;
  }
  assert.ok(sesReadiness('advisor@codifika.net').blockers.includes('sender_not_authorized'));
});

test('diagnostic CLI is offline, redacts credentials and reports missing readiness without touching private storage', () => {
  configure();
  const blocker =
    'data:text/javascript,' +
    encodeURIComponent(
      'import http from "node:http"; import https from "node:https"; import {syncBuiltinESMExports} from "node:module"; const block=()=>{throw new Error("Unexpected network access")}; globalThis.fetch=block; http.request=block; https.request=block; syncBuiltinESMExports();',
    );
  for (const complete of [false, true]) {
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        blocker,
        'apps/marketing/scripts/check-ses.mjs',
        '--no-env-file',
        '--readiness',
        'advisor@marketing.codifika.net',
      ],
      {
        env: { ...process.env, SES_SNS_TOPIC_ARN: complete ? process.env.SES_SNS_TOPIC_ARN : '' },
        encoding: 'utf8',
        timeout: 20000,
        windowsHide: true,
      },
    );
    assert.equal(result.error, undefined);
    assert.equal(result.status, complete ? 0 : 1, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.localConfigurationComplete, complete);
    assert.equal(report.sendsEmail, false);
    assert.equal(report.contactsAws, false);
    for (const secret of [
      process.env.AWS_ACCESS_KEY_ID,
      process.env.AWS_SECRET_ACCESS_KEY,
      process.env.MARKETING_AUTH_SECRET,
    ])
      assert.ok(!(result.stdout + result.stderr).includes(secret));
  }
  assert.equal(existsSync(process.env.MARKETING_DATA_DIR), false);
  assert.equal(existsSync(process.env.CODIFIKA_DATA_DIR), false);
});

function environmentResources(account, region, subscription = false, events = false) {
  const parameters = {
    'AWS::AccountId': account,
    'AWS::Region': region,
    EnableSubscription: String(subscription),
    EnableEvents: String(events),
  };
  function evaluate(value) {
    if (typeof value !== 'object') return value;
    if (value.Ref) return parameters[value.Ref];
    if (value.Condition) return evaluate(template.Conditions[value.Condition]);
    if (value['Fn::Equals'])
      return evaluate(value['Fn::Equals'][0]) === evaluate(value['Fn::Equals'][1]);
    if (value['Fn::And']) return value['Fn::And'].every(evaluate);
    throw new Error('Unexpected template condition');
  }
  return Object.entries(template.Resources)
    .filter(([, resource]) => evaluate({ Condition: resource.Condition }))
    .map(([name]) => name);
}

test('feedback template stages deployment and limits publication to the existing SES set without expanding sender IAM', () => {
  assert.equal(template.Parameters.EnableSubscription.Default, 'false');
  assert.equal(template.Parameters.EnableEvents.Default, 'false');
  assert.deepEqual(environmentResources('728183966673', 'us-east-2'), [
    'FeedbackTopic',
    'FeedbackTopicPolicy',
  ]);
  assert.equal(
    environmentResources('728183966673', 'us-east-2', true, false).includes('FeedbackDestination'),
    false,
  );
  assert.equal(environmentResources('728183966673', 'us-east-2', true, true).length, 4);
  assert.deepEqual(environmentResources('111111111111', 'us-east-2', true, true), []);
  assert.deepEqual(environmentResources('728183966673', 'us-east-1', true, true), []);
  const topic = template.Resources.FeedbackTopic.Properties;
  assert.equal(topic.FifoTopic, false);
  assert.equal(topic.SignatureVersion, '2');
  const subscription = template.Resources.FeedbackSubscription.Properties;
  assert.equal(subscription.Protocol, 'https');
  assert.equal(subscription.RawMessageDelivery, false);
  assert.equal(subscription.Endpoint, 'https://marketing.codifika.net/api/ses/webhook');
  const statement = template.Resources.FeedbackTopicPolicy.Properties.PolicyDocument.Statement;
  assert.equal(statement.length, 1);
  assert.deepEqual(statement[0].Principal, { Service: 'ses.amazonaws.com' });
  assert.equal(statement[0].Action, 'sns:Publish');
  assert.equal(statement[0].Condition.StringEquals['AWS:SourceAccount'], '728183966673');
  assert.equal(
    statement[0].Condition.StringEquals['AWS:SourceArn'],
    'arn:aws:ses:us-east-2:728183966673:configuration-set/my-first-configuration-set',
  );
  const destination = template.Resources.FeedbackDestination.Properties;
  assert.equal(destination.ConfigurationSetName, 'my-first-configuration-set');
  assert.deepEqual(destination.EventDestination.MatchingEventTypes, [
    'DELIVERY',
    'BOUNCE',
    'COMPLAINT',
    'REJECT',
    'DELIVERY_DELAY',
  ]);
  assert.equal(
    Object.values(template.Resources).some(
      (resource) =>
        resource.Type.startsWith('AWS::IAM::') || resource.Type === 'AWS::SES::ConfigurationSet',
    ),
    false,
  );
  const senderPolicy = JSON.parse(readFileSync('docs/aws/marketing-ses-send-policy.json', 'utf8'));
  assert.equal(senderPolicy.Statement[0].Action, 'ses:SendEmail');
  assert.ok(!JSON.stringify(senderPolicy).includes('sns:'));
});
