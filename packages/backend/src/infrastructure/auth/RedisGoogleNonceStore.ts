import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { GoogleNonceStore } from '../../domain/auth/ports.js';
import { REDIS_CLIENT } from './RedisRefreshTokenStore.js';

const NONCE_BYTES = 32;
export const GOOGLE_NONCE_TTL_SECONDS = 10 * 60;

@Injectable()
export class RedisGoogleNonceStore implements GoogleNonceStore {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  async issue(): Promise<string> {
    const nonce = randomBytes(NONCE_BYTES).toString('base64url');
    await this.redis.set(this.key(nonce), '1', 'EX', GOOGLE_NONCE_TTL_SECONDS);

    return nonce;
  }

  async exists(nonce: string): Promise<boolean> {
    return (await this.redis.exists(this.key(nonce))) === 1;
  }

  async consume(nonce: string): Promise<boolean> {
    // DEL reports 1 to exactly one of two concurrent callers.
    return (await this.redis.del(this.key(nonce))) === 1;
  }

  private key(nonce: string): string {
    return `google-nonce:${nonce}`;
  }
}
