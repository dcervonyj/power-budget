import { BankPsuContextError } from '../../../domain/bank/errors.js';

/** The PSU context of the owner's request, keyed by header name (any case), e.g. `Psu-Ip-Address`. */
export type EnableBankingPsuContext = Readonly<Record<string, string | undefined>>;

/**
 * All-or-none PSU header injection. An ASPSP with no `required_psu_headers` gets none, even
 * when a context is available; one that lists headers gets exactly those, and every one must
 * have a value, otherwise the call fails before it leaves (a half set is refused by banks).
 */
export function buildPsuHeaders(
  required: readonly string[],
  context: EnableBankingPsuContext | undefined,
): Record<string, string> {
  if (required.length === 0) {
    return {};
  }
  const byLowerName = lowerCased(context ?? {});
  const headers: Record<string, string> = {};
  for (const name of required) {
    const value = byLowerName.get(name.toLowerCase());
    if (value === undefined || value.trim() === '') {
      throw new BankPsuContextError('missing');
    }
    headers[name] = value;
  }

  return headers;
}

function lowerCased(context: EnableBankingPsuContext): Map<string, string> {
  const result = new Map<string, string>();
  for (const [name, value] of Object.entries(context)) {
    if (value !== undefined) {
      result.set(name.toLowerCase(), value);
    }
  }

  return result;
}
