import { createServer, type Server } from 'node:http';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ResendEmailChannel } from '../ResendEmailChannel.js';
import {
  classifyEmailFailure,
  EmailSendError,
  type EmailFailureClass,
} from '../../../domain/notifications/email-failure.js';
import {
  DEFAULT_EMAIL_FROM,
  MissingEmailConfigError,
  resolveEmailConfig,
} from '../email-config.js';

describe('ResendEmailChannel', () => {
  it('constructs without an API key so a development boot survives a missing RESEND_API_KEY', () => {
    expect(() => new ResendEmailChannel('', DEFAULT_EMAIL_FROM)).not.toThrow();
  });

  it('fails at send time when the API key is missing', async () => {
    const channel = new ResendEmailChannel('', DEFAULT_EMAIL_FROM);

    await expect(
      channel.send({
        to: 'user@example.com',
        subject: 'hi',
        html: '<p>hi</p>',
        idempotencyKey: 'notification-n-1',
      }),
    ).rejects.toThrow();
  });
});

describe('ResendEmailChannel timeout', () => {
  it('aborts a send the provider never answers', async () => {
    const server = createServer(() => undefined);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    vi.stubEnv('RESEND_BASE_URL', `http://127.0.0.1:${port}`);
    const channel = new ResendEmailChannel('re_test', DEFAULT_EMAIL_FROM, 100);

    try {
      await expect(
        channel.send({
          to: 'user@example.com',
          subject: 'hi',
          html: '<p>hi</p>',
          idempotencyKey: 'notification-n-1',
        }),
      ).rejects.toThrow();
    } finally {
      vi.unstubAllEnvs();
      server.closeAllConnections();
      server.close();
    }
  });
});

/**
 * Error bodies in the shape Resend documents (https://resend.com/docs/api-reference/errors):
 * `{ statusCode, name, message }`. Served over real HTTP so the SDK's own parsing runs.
 */
describe('ResendEmailChannel provider errors (OPS-002)', () => {
  const MESSAGE = {
    to: 'user@example.com',
    subject: 'hi',
    html: '<p>hi</p>',
    idempotencyKey: 'notification-n-1',
  };
  const servers: Server[] = [];

  async function answerWith(status: number, body: string): Promise<ResendEmailChannel> {
    const server = createServer((_req, res) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(body);
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    vi.stubEnv('RESEND_BASE_URL', `http://127.0.0.1:${port}`);

    return new ResendEmailChannel('re_test', DEFAULT_EMAIL_FROM, 2_000);
  }

  async function sendError(channel: ResendEmailChannel): Promise<unknown> {
    return channel.send(MESSAGE).then(
      () => undefined,
      (error: unknown) => error,
    );
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    for (const server of servers.splice(0)) {
      server.closeAllConnections();
      server.close();
    }
  });

  it.each<[string, number, string, number | null, string | null, EmailFailureClass]>([
    [
      'a malformed recipient',
      422,
      '{"statusCode":422,"name":"validation_error","message":"Invalid `to` field. The email address needs to follow the `email@example.com` or `Name <email@example.com>` format."}',
      422,
      'invalid_recipient',
      { kind: 'permanent', reason: 'invalid_recipient' },
    ],
    [
      'an unverified sender domain',
      403,
      '{"statusCode":403,"name":"validation_error","message":"The power-budget.com domain is not verified. Please, add and verify your domain on https://resend.com/domains"}',
      403,
      'validation_error',
      { kind: 'permanent', reason: 'provider_not_authorized' },
    ],
    [
      'a missing subject',
      422,
      '{"statusCode":422,"name":"missing_required_field","message":"Missing `subject` field."}',
      422,
      'missing_required_field',
      { kind: 'permanent', reason: 'provider_rejected' },
    ],
    [
      'a rate limit',
      429,
      '{"statusCode":429,"name":"rate_limit_exceeded","message":"Too many requests. You can only make 2 requests per second."}',
      429,
      'rate_limit_exceeded',
      { kind: 'transient' },
    ],
    [
      'a provider 500',
      500,
      '{"statusCode":500,"name":"internal_server_error","message":"An unexpected error occurred."}',
      500,
      'internal_server_error',
      { kind: 'transient' },
    ],
    [
      'a gateway page that is not JSON',
      502,
      '<html><body>Bad gateway</body></html>',
      502,
      'application_error',
      { kind: 'transient' },
    ],
    [
      'a 400 JSON body that is not Resend-shaped',
      400,
      '{"error":"blocked by proxy"}',
      null,
      null,
      { kind: 'transient' },
    ],
  ])(
    'maps %s (HTTP %s) to an EmailSendError the classifier understands',
    async (_name, status, body, statusCode, code, expected) => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const channel = await answerWith(status, body);

      const error = await sendError(channel);

      expect(error).toBeInstanceOf(EmailSendError);
      expect(error).toMatchObject({ statusCode, code });
      expect(classifyEmailFailure(error)).toEqual(expected);
    },
  );

  it('resolves when the provider accepts the email', async () => {
    const channel = await answerWith(200, '{"id":"49a3999c-0ce1-4ea6-ab68-afcd6dc2e794"}');

    await expect(channel.send(MESSAGE)).resolves.toBeUndefined();
  });
});

describe('resolveEmailConfig (worker boot check)', () => {
  it.each(['production', 'staging'])('refuses NODE_ENV=%s without RESEND_API_KEY', (nodeEnv) => {
    expect(() => resolveEmailConfig({ NODE_ENV: nodeEnv, RESEND_API_KEY: ' ' })).toThrow(
      MissingEmailConfigError,
    );
  });

  it('allows a missing key in development and tests', () => {
    expect(resolveEmailConfig({ NODE_ENV: 'test' })).toEqual({
      resendApiKey: '',
      from: DEFAULT_EMAIL_FROM,
    });
  });

  it('defaults the sender to the power-budget.com domain', () => {
    expect(DEFAULT_EMAIL_FROM).toBe('Power Budget <noreply@power-budget.com>');
  });

  it('uses RESEND_API_KEY and EMAIL_FROM when set', () => {
    expect(
      resolveEmailConfig({
        NODE_ENV: 'production',
        RESEND_API_KEY: 're_live_123',
        EMAIL_FROM: 'Budget <mail@example.com>',
      }),
    ).toEqual({ resendApiKey: 're_live_123', from: 'Budget <mail@example.com>' });
  });
});
