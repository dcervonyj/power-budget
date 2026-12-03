import { foldForSearch } from '@power-budget/shared-app';
import type { BankCatalogEntryDto, BankProviderDto } from '@power-budget/shared-app/contract';

export type Provider = BankProviderDto;
export type Step = 'bank' | 'scope' | 'connect';

export interface Bank {
  readonly id: string;
  readonly name: string;
  readonly provider: Provider;
}

/** A bank of `GET /bank-connections/catalogue`; the entry names the provider that serves it. */
export function bankOf(entry: BankCatalogEntryDto): Bank {
  return { id: entry.bankId, name: entry.name, provider: entry.provider };
}

export function matchingBanks(banks: readonly Bank[], search: string): Bank[] {
  const query = foldForSearch(search.trim());

  return banks.filter((bank) => foldForSearch(bank.name).includes(query));
}

export function previousStep(step: Step): Step {
  switch (step) {
    case 'connect':
      return 'scope';
    case 'scope':
    case 'bank':
      return 'bank';
  }
}
