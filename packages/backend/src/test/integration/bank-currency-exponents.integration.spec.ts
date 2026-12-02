import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as schema from '../../../drizzle/schema.js';
import { DrizzleCurrencyExponentSource } from '../../infrastructure/bank/DrizzleCurrencyExponentSource.js';
import { ScopedPool } from '../../infrastructure/database/ScopedPool.js';
import { getPool, startContainers, stopContainers } from './setup.js';

let fixtures: Pool;
let appPool: Pool;
let source: DrizzleCurrencyExponentSource;

describe('Integration: DrizzleCurrencyExponentSource (BNK-004, migration 0026 seed)', () => {
  beforeAll(async () => {
    const containers = await startContainers();
    fixtures = getPool();
    appPool = ScopedPool.create({ connectionString: containers.appDatabaseUrl, max: 1 }, null);
    source = new DrizzleCurrencyExponentSource(drizzle(appPool, { schema }));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await appPool?.end();
    await stopContainers();
  });

  it('reads the exponents the migration seeded', async () => {
    const exponents = await source.load();

    expect(exponents.get('PLN')).toBe(2);
    expect(exponents.get('JPY')).toBe(0);
    expect(exponents.get('KWD')).toBe(3);
    expect(exponents.get('ZZZ')).toBeUndefined();
  });

  it('seeds the ISO 4217 minor units, not the cash digits Intl reports', async () => {
    const exponents = await source.load();
    const of = (codes: string) => codes.split(' ').map((code) => [code, exponents.get(code)]);

    expect(of('HUF AFN ALL COP IDR IRR KPW LAK LBP MGA MMK SLL SOS SYP YER')).toEqual(
      of('HUF AFN ALL COP IDR IRR KPW LAK LBP MGA MMK SLL SOS SYP YER').map(([c]) => [c, 2]),
    );
    expect(of('IQD BHD JOD KWD LYD OMR TND').map(([, e]) => e)).toEqual([3, 3, 3, 3, 3, 3, 3]);
    expect(
      of('BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF').map(([, e]) => e),
    ).toEqual(new Array(16).fill(0));
    expect([exponents.get('CLF'), exponents.get('UYW'), exponents.get('UYI')]).toEqual([4, 4, 0]);
  });

  it('caches for 10 minutes, then reads the table again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-02T10:00:00Z'));
    const fresh = new DrizzleCurrencyExponentSource(drizzle(appPool, { schema }));
    await fresh.load();
    await fixtures.query(`UPDATE currencies SET exponent = 3 WHERE code = 'PLN'`);
    try {
      vi.setSystemTime(new Date('2026-12-02T10:09:00Z'));
      expect((await fresh.load()).get('PLN')).toBe(2);

      vi.setSystemTime(new Date('2026-12-02T10:11:00Z'));
      expect((await fresh.load()).get('PLN')).toBe(3);
    } finally {
      await fixtures.query(`UPDATE currencies SET exponent = 2 WHERE code = 'PLN'`);
    }
  });
});
