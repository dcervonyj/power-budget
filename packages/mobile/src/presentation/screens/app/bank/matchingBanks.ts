import { foldForSearch } from '@power-budget/shared-app';
import type { Bank } from '../../../../application/bank/BankConnectionsStore.js';

/** The banks whose name contains the search text, ignoring case, accents and surrounding spaces. */
export function matchingBanks(banks: readonly Bank[], search: string): Bank[] {
  const query = foldForSearch(search.trim());

  return banks.filter((bank) => foldForSearch(bank.name).includes(query));
}
