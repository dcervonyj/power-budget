const COUNTRY_PREFIX = /^[A-Z]{2}:/;
const BIC_SUFFIX = /_[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/;

/** GoCardless institution ids of banks this app showed before Enable Banking. */
const LEGACY_NAMES: Readonly<Record<string, string>> = {
  PKO_BPKOPLPW: 'PKO Bank Polski',
  MBANK_BREXPLPW: 'mBank',
  ING_INGBPLPW: 'ING Bank Śląski',
  SANTANDER_WBKPPLPP: 'Santander Bank Polska',
  WISE: 'Wise',
};

/**
 * The bank's name for people. Enable Banking ids read `PL:PKO Bank Polski` (country and name),
 * Wise is the id `wise`, GoCardless ids read `PKO_BPKOPLPW` (name and BIC); anything unknown
 * loses its country prefix or BIC suffix and is shown as it is.
 */
export function bankDisplayName(bankId: string): string {
  const legacy = LEGACY_NAMES[bankId.toUpperCase()];
  if (legacy !== undefined) {
    return legacy;
  }

  return bankId.replace(COUNTRY_PREFIX, '').replace(BIC_SUFFIX, '').replace(/_/g, ' ');
}
