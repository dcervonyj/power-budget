const COUNTRY_PREFIX = /^[A-Z]{2}:/;

/**
 * The bank's name for people. Enable Banking ids read `PL:PKO Bank Polski` (country and name),
 * Wise is the id `wise`; anything else is shown as it is.
 */
export function bankDisplayName(bankId: string): string {
  if (bankId === 'wise') {
    return 'Wise';
  }

  return bankId.replace(COUNTRY_PREFIX, '');
}
