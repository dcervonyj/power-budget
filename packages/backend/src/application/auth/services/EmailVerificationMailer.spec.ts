import { describe, it, expect, beforeEach } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import { UserId } from '@power-budget/core';
import type {
  AppConfigPort,
  EmailVerificationTokenRepository,
} from '../../../domain/auth/ports.js';
import type { NotificationOutbox } from '../../../domain/notifications/ports.js';
import {
  EMAIL_VERIFICATION_TTL_MS,
  EmailVerificationMailer,
  hashVerificationToken,
} from './EmailVerificationMailer.js';

const USER_ID = UserId.of('01900000-0000-7000-8000-000000000001');

describe('EmailVerificationMailer', () => {
  let tokenRepo: ReturnType<typeof createMock<EmailVerificationTokenRepository>>;
  let outbox: ReturnType<typeof createMock<NotificationOutbox>>;
  let config: ReturnType<typeof createMock<AppConfigPort>>;
  let mailer: EmailVerificationMailer;

  beforeEach(() => {
    tokenRepo = createMock<EmailVerificationTokenRepository>();
    outbox = createMock<NotificationOutbox>();
    config = createMock<AppConfigPort>();
    config.get.mockReturnValue('https://app.example.com/');
    mailer = new EmailVerificationMailer(tokenRepo, outbox, config);
  });

  it('stores only the token hash, expiring in 24 hours, and mails the raw token link', async () => {
    const before = Date.now();

    await mailer.send(USER_ID);

    const saved = tokenRepo.replaceForUser.mock.calls[0]?.[0];
    const mail = outbox.enqueue.mock.calls[0]?.[0];
    if (saved === undefined || mail === undefined) {
      throw new Error('token or mail missing');
    }
    const link = String(mail.payload['link']);
    const rawToken = new URL(link).searchParams.get('token') ?? '';
    expect(link.startsWith('https://app.example.com/auth/verify-email?token=')).toBe(true);
    expect(rawToken).toHaveLength(64);
    expect(saved.tokenHash).toBe(hashVerificationToken(rawToken));
    expect(saved.tokenHash).not.toBe(rawToken);
    expect(saved.userId).toBe(USER_ID);
    expect(saved.expiresAt.getTime()).toBeGreaterThanOrEqual(before + EMAIL_VERIFICATION_TTL_MS);
    expect(mail.kind).toBe('email_verification');
    expect(mail.recipientUserId).toBe(USER_ID);
  });

  it('issues a different token every time', async () => {
    await mailer.send(USER_ID);
    await mailer.send(USER_ID);

    const [first, second] = tokenRepo.replaceForUser.mock.calls;
    expect(first?.[0].tokenHash).not.toBe(second?.[0].tokenHash);
  });
});
