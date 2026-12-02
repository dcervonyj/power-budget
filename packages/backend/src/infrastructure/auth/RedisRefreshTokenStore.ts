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

export class RedisRefreshTokenStore implements RefreshTokenStore {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async issue(userId: UserId, ttlSeconds: number): Promise<string> {
    const token = generateToken();
    const key = `refresh:${hash(token)}`;
    await this.redis.set(key, userId, 'EX', ttlSeconds);
    await this.track(userId, hash(token), ttlSeconds);

    return token;
  }

  async rotate(oldToken: string): Promise<{ userId: UserId; newToken: string } | null> {
    const oldKey = `refresh:${hash(oldToken)}`;
    // GETDEL is atomic: of two concurrent rotations only one sees the user (audit M9).
    const userId = await this.redis.getdel(oldKey);
    if (!userId) {
      return null;
    }

    const ttl = 60 * 60 * 24 * 30; // 30 days
    const newToken = generateToken();
    const newKey = `refresh:${hash(newToken)}`;
    await this.redis.set(newKey, userId, 'EX', ttl);
    await this.redis.srem(userSetKey(userId), hash(oldToken));
    await this.track(userId, hash(newToken), ttl);

    // The value was written from a UserId in this store (`redis.set(newKey, userId)`); Redis returns it as a string.
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
    return { userId: userId as UserId, newToken };
  }

  async revoke(token: string): Promise<void> {
    const key = `refresh:${hash(token)}`;
    await this.redis.del(key);
  }

  async revokeAllForUser(userId: UserId): Promise<void> {
    const setKey = userSetKey(userId);
    const hashes = await this.redis.smembers(setKey);
    const keys = hashes.map(refreshKey);
    await this.redis.del(setKey, ...keys);
  }

  /** The per-user index that lets revokeAllForUser find the opaque, hash-keyed tokens. */
  private async track(userId: string, tokenHash: string, ttlSeconds: number): Promise<void> {
    const setKey = userSetKey(userId);
    await this.redis.sadd(setKey, tokenHash);
    await this.redis.expire(setKey, ttlSeconds);
  }
}

function userSetKey(userId: string): string {
  return `refresh-user:${userId}`;
}

function refreshKey(tokenHash: string): string {
  return `refresh:${tokenHash}`;
}
