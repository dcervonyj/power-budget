import type { Bank } from '../../../../application/bank/BankConnectionsStore.js';

/** The banks whose name contains the search text, ignoring case, accents and surrounding spaces. */
export function matchingBanks(banks: readonly Bank[], search: string): Bank[] {
  const query = fold(search.trim());

  return banks.filter((bank) => fold(bank.name).includes(query));
}

function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}
