import { createHash, randomBytes } from 'node:crypto';
import { Inject } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { UserId } from '@power-budget/core';
import type { RefreshTokenStore } from '../../domain/auth/ports.js';

export const REDIS_CLIENT = 'REDIS_CLIENT';

function hash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function generateToken(): string {
  return randomBytes(32).toString('hex');
}

/**
 * Refresh tokens are opaque and keyed by hash. The value is `<userId>:<sessionVersion>`;
 * a token stored before sessions were versioned holds the bare user id and counts as
 * version 0. Revocation by account claim is not done here: the user's durable session version
 * moves on and RefreshTokenUseCase rejects every token of an older version, whenever it was
 * issued and however it was rotated (AUTH-002).
 */
export class RedisRefreshTokenStore implements RefreshTokenStore {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async issue(userId: UserId, sessionVersion: number, ttlSeconds: number): Promise<string> {
    const token = generateToken();
    await this.redis.set(refreshKey(hash(token)), encode(userId, sessionVersion), 'EX', ttlSeconds);

    return token;
  }

  async rotate(
    oldToken: string,
  ): Promise<{ userId: UserId; sessionVersion: number; newToken: string } | null> {
    // GETDEL is atomic: of two concurrent rotations only one sees the user (audit M9).
    const stored = await this.redis.getdel(refreshKey(hash(oldToken)));
    if (!stored) {
      return null;
    }

    const { userId, sessionVersion } = decode(stored);
    const ttl = 60 * 60 * 24 * 30; // 30 days
    const newToken = generateToken();
    await this.redis.set(refreshKey(hash(newToken)), stored, 'EX', ttl);

    // The value was written from a UserId in this store; Redis returns it as a string.
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
    return { userId: userId as UserId, sessionVersion, newToken };
  }

  async revoke(token: string): Promise<void> {
    await this.redis.del(refreshKey(hash(token)));
  }
}

function encode(userId: string, sessionVersion: number): string {
  return `${userId}:${sessionVersion}`;
}

function decode(stored: string): { userId: string; sessionVersion: number } {
  const split = stored.lastIndexOf(':');
  if (split < 0) {
    return { userId: stored, sessionVersion: 0 };
  }

  return { userId: stored.slice(0, split), sessionVersion: Number(stored.slice(split + 1)) };
}

function refreshKey(tokenHash: string): string {
  return `refresh:${tokenHash}`;
}
