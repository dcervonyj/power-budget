import { describe, it, expect, beforeEach } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import { NotificationEventId, UserId } from '@power-budget/core';
import type {
  AppConfigPort,
  EmailVerificationTokenRepository,
} from '../../../domain/auth/ports.js';
import type { NotificationDispatchQueue } from '../../../domain/notifications/ports.js';
import {
  EMAIL_VERIFICATION_TTL_MS,
  EmailVerificationMailer,
  hashVerificationToken,
} from './EmailVerificationMailer.js';

const USER_ID = UserId.of('01900000-0000-7000-8000-000000000001');
const OUTBOX_ID = NotificationEventId.of('01900000-0000-7000-8000-0000000000aa');

describe('EmailVerificationMailer', () => {
  let tokenRepo: ReturnType<typeof createMock<EmailVerificationTokenRepository>>;
  let dispatchQueue: ReturnType<typeof createMock<NotificationDispatchQueue>>;
  let config: ReturnType<typeof createMock<AppConfigPort>>;
  let mailer: EmailVerificationMailer;

  beforeEach(() => {
    tokenRepo = createMock<EmailVerificationTokenRepository>();
    dispatchQueue = createMock<NotificationDispatchQueue>();
    config = createMock<AppConfigPort>();
    config.get.mockReturnValue('https://app.example.com/');
    mailer = new EmailVerificationMailer(tokenRepo, dispatchQueue, config);
  });

  it('stores only the token hash, expiring in 24 hours, and mails the raw token link', async () => {
    const before = Date.now();
    tokenRepo.replaceForUser.mockResolvedValue(OUTBOX_ID);

    await mailer.send(USER_ID);

    const [userId, saved] = tokenRepo.replaceForUser.mock.calls[0] ?? [];
    if (saved === undefined) {
      throw new Error('token missing');
    }
    const link = String(saved.notification.payload['link']);
    const rawToken = new URL(link).searchParams.get('token') ?? '';
    expect(link.startsWith('https://app.example.com/auth/verify-email?token=')).toBe(true);
    expect(rawToken).toHaveLength(64);
    expect(saved.tokenHash).toBe(hashVerificationToken(rawToken));
    expect(saved.tokenHash).not.toBe(rawToken);
    expect(userId).toBe(USER_ID);
    expect(saved.expiresAt.getTime()).toBeGreaterThanOrEqual(before + EMAIL_VERIFICATION_TTL_MS);
    expect(saved.notification.dedupeKey).toBe(`email_verification:${USER_ID}:${saved.tokenHash}`);
    expect(dispatchQueue.schedule).toHaveBeenCalledWith(OUTBOX_ID);
  });

  it('issues a different token every time', async () => {
    await mailer.send(USER_ID);
    await mailer.send(USER_ID);

    const [first, second] = tokenRepo.replaceForUser.mock.calls;
    expect(first?.[1].tokenHash).not.toBe(second?.[1].tokenHash);
  });

  it('writes nothing and schedules nothing when the token and mail cannot be stored', async () => {
    tokenRepo.replaceForUser.mockRejectedValue(new Error('outbox down'));

    await expect(mailer.send(USER_ID)).rejects.toThrow('outbox down');
    expect(dispatchQueue.schedule).not.toHaveBeenCalled();
  });

  it('leaves the mail to the relay when scheduling fails after the commit', async () => {
    tokenRepo.replaceForUser.mockResolvedValue(OUTBOX_ID);
    dispatchQueue.schedule.mockRejectedValue(new Error('redis down'));

    await expect(mailer.send(USER_ID)).resolves.toBeUndefined();
  });
});
