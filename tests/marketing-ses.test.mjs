import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import '../apps/marketing/scripts/register-ts.mjs';

const { sesConfiguration, sesSender, createSesClient, sendSesEmail } =
  await import('../apps/marketing/lib/ses.ts');
const { deliveryConfiguration, senderReady, sendCampaignEmail, DeliveryUncertainError } =
  await import('../apps/marketing/lib/email-delivery.ts');

const account = { email: 'advisor@example.test', name: 'Asesor de prueba' };
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS8sAAAAASUVORK5CYII=',
  'base64',
);
const message = {
  to: 'recipient@example.test',
  subject: 'Prueba aislada de SES',
  text: 'Contenido de prueba; no se envía fuera del proceso de test.',
};

function configure() {
  Object.assign(process.env, {
    MARKETING_EMAIL_PROVIDER: 'ses',
    MARKETING_SEND_ENABLED: 'true',
    AWS_REGION: 'us-east-2',
    AWS_ACCESS_KEY_ID: randomBytes(10).toString('hex').toUpperCase(),
    AWS_SECRET_ACCESS_KEY: randomBytes(30).toString('base64'),
    SES_DOMAIN: 'marketing.codifika.net',
    SES_FEEDBACK_EMAIL: 'feedback@marketing.codifika.net',
    SES_SENDER_MODE: 'mapped',
    SES_SENDER_MAP: JSON.stringify({ [account.email]: 'qa@marketing.codifika.net' }),
  });
  delete process.env.AWS_SESSION_TOKEN;
}

function stubClient(handler) {
  const client = createSesClient();
  let calls = 0;
  // Replace only the HTTP transport. Real SDK serialization, signing and retry logic still run.
  client.config.requestHandler.handle = async (request) => {
    calls++;
    return handler(request);
  };
  return { client, calls: () => calls };
}

function response(statusCode, data) {
  return {
    response: {
      statusCode,
      headers: { 'content-type': 'application/json' },
      body: Readable.from([JSON.stringify(data)]),
    },
  };
}

test('SES configuration fails closed and never silently falls back to Mailgun', () => {
  configure();
  assert.equal(deliveryConfiguration().enabled, true);
  assert.equal(senderReady(account), true);
  assert.equal(senderReady({ ...account, email: 'other@example.test' }), false);
  assert.equal(
    JSON.stringify(deliveryConfiguration()).includes(process.env.AWS_SECRET_ACCESS_KEY),
    false,
  );
  for (const invalid of ['unknown', 'SES', 'ses ']) {
    process.env.MARKETING_EMAIL_PROVIDER = invalid;
    assert.equal(deliveryConfiguration().enabled, false);
  }
  process.env.MARKETING_EMAIL_PROVIDER = 'ses';
  process.env.MARKETING_SEND_ENABLED = 'false';
  assert.equal(deliveryConfiguration().configured, true);
  assert.equal(senderReady(account), false);
  process.env.MARKETING_SEND_ENABLED = 'true';
  process.env.AWS_REGION = 'us-east-1';
  assert.equal(sesConfiguration().configured, false);
  process.env.AWS_REGION = 'us-east-2';
  process.env.SES_CONFIGURATION_SET = 'unapproved-configuration-set';
  assert.equal(sesConfiguration().configured, false);
  process.env.SES_CONFIGURATION_SET = 'my-first-configuration-set';
  assert.equal(sesConfiguration().configured, true);
  delete process.env.AWS_SECRET_ACCESS_KEY;
  assert.equal(sesConfiguration().configured, false);
});

test('sender mapping rejects malformed maps, shared mailboxes, other domains and header injection', () => {
  configure();
  assert.equal(sesSender(account).email, 'qa@marketing.codifika.net');
  assert.equal(sesSender({ ...account, name: 'Name\r\nBcc: hidden@example.test' }), undefined);
  for (const map of [
    'not JSON',
    '[]',
    'null',
    '{}',
    JSON.stringify({ [account.email]: 'qa@codifika.net' }),
    JSON.stringify({ [account.email]: 'qa@marketing.codifika.net\r\nBcc: hidden@example.test' }),
    JSON.stringify({
      [account.email]: 'qa@marketing.codifika.net',
      'other@example.test': 'qa@marketing.codifika.net',
    }),
  ]) {
    process.env.SES_SENDER_MAP = map;
    assert.equal(sesConfiguration().configured, false, map);
  }
});

test('account sender mode uses the exact account mailbox and rejects other domains or unknown modes', async () => {
  configure();
  process.env.SES_SENDER_MODE = 'account';
  process.env.SES_SENDER_MAP = '{}';
  const advisor = { email: 'Advisor@marketing.codifika.net', name: 'Asesor de prueba' };
  assert.equal(sesConfiguration().configured, true);
  assert.deepEqual(sesSender(advisor), {
    email: 'advisor@marketing.codifika.net',
    name: advisor.name,
  });
  for (const email of [
    account.email,
    'advisor@codifika.net',
    'advisor@sub.marketing.codifika.net',
    'advisor@marketing.codifika.net.other.test',
    'advisor@marketing.codifika.net\r\nBcc: hidden@example.test',
  ]) {
    assert.equal(sesSender({ ...advisor, email }), undefined);
    assert.equal(senderReady({ ...advisor, email }), false);
  }
  process.env.SES_SENDER_MAP = JSON.stringify({ [advisor.email]: 'other@marketing.codifika.net' });
  assert.equal(sesSender(advisor).email, 'advisor@marketing.codifika.net');
  const { client, calls } = stubClient((request) => {
    const body = JSON.parse(
      typeof request.body === 'string' ? request.body : new TextDecoder().decode(request.body),
    );
    assert.match(body.FromEmailAddress, /<advisor@marketing\.codifika\.net>$/);
    assert.deepEqual(body.ReplyToAddresses, ['advisor@marketing.codifika.net']);
    return response(200, { MessageId: 'fixture-account-sender' });
  });
  try {
    await sendSesEmail({ ...message, from: 'other@marketing.codifika.net' }, advisor, client);
    assert.equal(calls(), 1);
    process.env.SES_SENDER_MODE = 'invalid';
    assert.equal(sesConfiguration().configured, false);
    assert.equal(sesSender(advisor), undefined);
    await assert.rejects(() => sendSesEmail(message, advisor, client), /disabled/);
    assert.equal(calls(), 1);
  } finally {
    client.destroy();
  }
});

test('real SDK request uses the approved advisor, one recipient, protected headers and byte-exact attachments', async () => {
  configure();
  process.env.AWS_ENDPOINT_URL = 'https://untrusted.example.test';
  const { client, calls } = stubClient((request) => {
    assert.equal(request.hostname, 'email.us-east-2.amazonaws.com');
    assert.equal(request.protocol, 'https:');
    assert.equal(request.path, '/v2/email/outbound-emails');
    assert.match(request.headers.authorization, /^AWS4-HMAC-SHA256 /);
    const body = JSON.parse(
      typeof request.body === 'string' ? request.body : new TextDecoder().decode(request.body),
    );
    assert.match(body.FromEmailAddress, /<qa@marketing\.codifika\.net>$/);
    assert.deepEqual(body.ReplyToAddresses, ['qa@marketing.codifika.net']);
    assert.equal(body.FeedbackForwardingEmailAddress, 'feedback@marketing.codifika.net');
    assert.equal(body.ConfigurationSetName, 'my-first-configuration-set');
    assert.deepEqual(body.Destination, { ToAddresses: [message.to] });
    assert.equal(body.Content.Simple.Body.Html.Data.includes('<script'), false);
    assert.match(body.Content.Simple.Body.Html.Data, /Dejar de recibir/);
    assert.deepEqual(body.Content.Simple.Headers, [
      { Name: 'List-Unsubscribe', Value: '<https://marketing.example.test/baja?token=fixture>' },
      { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
    ]);
    const [inline, attachment] = body.Content.Simple.Attachments;
    assert.equal(inline.ContentDisposition, 'INLINE');
    assert.equal(inline.ContentId, 'fixture.png');
    assert.equal(attachment.ContentDisposition, 'ATTACHMENT');
    assert.equal(attachment.FileName, 'attachment.png');
    assert.deepEqual(Buffer.from(inline.RawContent, 'base64'), png);
    assert.deepEqual(Buffer.from(attachment.RawContent, 'base64'), png);
    assert.deepEqual(body.EmailTags, [{ Name: 'campaign', Value: 'fixture-campaign' }]);
    return response(200, { MessageId: 'fixture-message-id' });
  });
  try {
    const id = await sendSesEmail(
      {
        ...message,
        from: 'injected@example.test',
        html: '<p>Contenido</p><img src="cid:fixture.png"><script>alert(1)</script>',
        inlineImages: [{ cid: 'fixture.png', contentType: 'image/png', buffer: png }],
        attachments: [{ name: 'attachment.png', contentType: 'image/png', buffer: png }],
        unsubscribeUrl: 'https://marketing.example.test/baja?token=fixture',
        tag: 'fixture-campaign',
      },
      account,
      client,
    );
    assert.equal(id, 'fixture-message-id');
    assert.equal(calls(), 1);
  } finally {
    client.destroy();
    delete process.env.AWS_ENDPOINT_URL;
  }
});

test('SES rejects invalid messages and disabled/unmapped accounts before contacting a provider', async () => {
  configure();
  const { client, calls } = stubClient(() => {
    throw new Error('Unexpected request');
  });
  try {
    for (const input of [
      { ...message, to: 'one@example.test,two@example.test' },
      { ...message, subject: 'Subject\r\nBcc: hidden@example.test' },
      { ...message, unsubscribeUrl: 'javascript:alert(1)' },
      { ...message, html: '<img src="cid:missing.png">' },
      {
        ...message,
        attachments: [
          { name: 'fake.png', contentType: 'image/png', buffer: Buffer.from('invalid') },
        ],
      },
    ])
      await assert.rejects(() => sendSesEmail(input, account, client));
    await assert.rejects(() =>
      sendSesEmail(message, { ...account, email: 'another@example.test' }, client),
    );
    process.env.MARKETING_SEND_ENABLED = 'false';
    await assert.rejects(() => sendSesEmail(message, account, client), /disabled/);
    await assert.rejects(() => sendCampaignEmail(message, account), /disabled/);
    assert.equal(calls(), 0);
  } finally {
    client.destroy();
  }
});

for (const result of ['timeout', 'server-error', 'no-message-id', 'rejected']) {
  test(`SES ${result}: one attempt only, sanitized error and conservative acceptance state`, async () => {
    configure();
    const { client, calls } = stubClient(() => {
      if (result === 'timeout')
        throw new Error(`Sensitive fixture ${process.env.AWS_SECRET_ACCESS_KEY}`);
      if (result === 'server-error')
        return response(500, { message: 'Server failed', __type: 'InternalServerError' });
      if (result === 'rejected')
        return response(403, {
          message: 'Sensitive provider diagnostic',
          __type: 'AccessDeniedException',
        });
      return response(200, {});
    });
    try {
      await assert.rejects(
        () => sendSesEmail(message, account, client),
        (error) => {
          assert.equal(error instanceof DeliveryUncertainError, result !== 'rejected');
          assert.equal(error.message.includes(process.env.AWS_SECRET_ACCESS_KEY), false);
          assert.equal(error.message.includes('Sensitive'), false);
          return true;
        },
      );
      assert.equal(calls(), 1);
    } finally {
      client.destroy();
    }
  });
}
