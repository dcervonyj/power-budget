import type { Bank } from '../../../../application/bank/BankConnectionsStore.js';

/** The banks whose name contains the search text, ignoring case and surrounding spaces. */
export function matchingBanks(banks: readonly Bank[], search: string): Bank[] {
  const query = search.trim().toLowerCase();

  return banks.filter((bank) => bank.name.toLowerCase().includes(query));
}
