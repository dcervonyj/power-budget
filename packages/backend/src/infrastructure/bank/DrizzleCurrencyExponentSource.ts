import { Inject, Injectable } from '@nestjs/common';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../../../drizzle/schema.js';
import { DRIZZLE_DB } from '../database/database.module.js';
import type {
  CurrencyExponents,
  CurrencyExponentSource,
} from './enable-banking/CurrencyExponents.js';

const TTL_MS = 10 * 60 * 1000;

interface Cached {
  readonly loadedAt: number;
  readonly exponents: CurrencyExponents;
}

/** The `currencies` table (global reference data, seeded by migration 0026), cached for 10 minutes. */
@Injectable()
export class DrizzleCurrencyExponentSource implements CurrencyExponentSource {
  private cached: Cached | null = null;

  constructor(@Inject(DRIZZLE_DB) private readonly db: NodePgDatabase<typeof schema>) {}

  async load(): Promise<CurrencyExponents> {
    if (this.cached !== null && Date.now() - this.cached.loadedAt < TTL_MS) {
      return this.cached.exponents;
    }
    const rows = await this.db
      .select({ code: schema.currencies.code, exponent: schema.currencies.exponent })
      .from(schema.currencies);
    const exponents: CurrencyExponents = new Map(rows.map((r) => [r.code, r.exponent]));
    this.cached = { loadedAt: Date.now(), exponents };

    return exponents;
  }
}
