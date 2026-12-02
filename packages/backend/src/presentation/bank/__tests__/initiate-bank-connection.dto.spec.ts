import 'reflect-metadata';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { BANK_PROVIDERS } from '@power-budget/core';
import { InitiateBankConnectionDto } from '../dto/bank.dto.js';
import { toBankCatalogEntryDto } from '../dto/bank-response.dto.js';

function dtoWith(provider: string | undefined): InitiateBankConnectionDto {
  const dto = new InitiateBankConnectionDto();
  dto.bankId = 'PL:PKO Bank Polski';
  dto.redirectUri = 'https://app.example/bank/consent/callback';
  if (provider !== undefined) {
    Object.assign(dto, { provider });
  }

  return dto;
}

describe('InitiateBankConnectionDto provider', () => {
  it.each(BANK_PROVIDERS)('accepts the known provider %s', async (provider) => {
    expect(await validate(dtoWith(provider))).toEqual([]);
  });

  it('accepts enable_banking, the provider the backend implements', async () => {
    expect(await validate(dtoWith('enable_banking'))).toEqual([]);
  });

  it.each(['nordigen', 'GoCardless', ''])('rejects the provider %j', async (provider) => {
    const errors = await validate(dtoWith(provider));

    expect(errors.map((error) => error.property)).toEqual(['provider']);
  });

  it('rejects a missing provider', async () => {
    const errors = await validate(dtoWith(undefined));

    expect(errors.map((error) => error.property)).toEqual(['provider']);
  });
});

describe('toBankCatalogEntryDto', () => {
  it('carries the provider of each bank', () => {
    expect(
      toBankCatalogEntryDto({
        bankId: 'PL:PKO Bank Polski',
        name: 'PKO Bank Polski',
        countryCode: 'PL',
        logoUrl: null,
        provider: 'enable_banking',
      }),
    ).toEqual({
      bankId: 'PL:PKO Bank Polski',
      name: 'PKO Bank Polski',
      countryCode: 'PL',
      logoUrl: null,
      provider: 'enable_banking',
    });
  });
});
