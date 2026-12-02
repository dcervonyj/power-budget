/** Defaults of REQ-003: households that never change the setting keep 80 % and 100 %. */
export const DEFAULT_OVER_BUDGET_THRESHOLDS: readonly number[] = [80, 100];
export const OVER_BUDGET_THRESHOLD_MIN = 1;
export const OVER_BUDGET_THRESHOLD_MAX = 200;
export const OVER_BUDGET_THRESHOLDS_MAX_COUNT = 3;

export type OverBudgetThresholdsError =
  'empty' | 'too_many' | 'not_integer' | 'out_of_range' | 'duplicate';

export type OverBudgetThresholdsResult =
  | { readonly ok: true; readonly value: number[] }
  | { readonly ok: false; readonly error: OverBudgetThresholdsError };

/**
 * Checks a list of percent thresholds: 1 to 3 whole numbers in 1..200, no duplicates.
 * The accepted list is returned sorted ascending.
 */
export function validateOverBudgetThresholds(values: unknown): OverBudgetThresholdsResult {
  if (!Array.isArray(values)) {
    return { ok: false, error: 'not_integer' };
  }
  if (values.length === 0) {
    return { ok: false, error: 'empty' };
  }
  if (values.length > OVER_BUDGET_THRESHOLDS_MAX_COUNT) {
    return { ok: false, error: 'too_many' };
  }
  const numbers: number[] = [];
  for (const value of values) {
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      return { ok: false, error: 'not_integer' };
    }
    if (value < OVER_BUDGET_THRESHOLD_MIN || value > OVER_BUDGET_THRESHOLD_MAX) {
      return { ok: false, error: 'out_of_range' };
    }
    numbers.push(value);
  }
  if (new Set(numbers).size !== numbers.length) {
    return { ok: false, error: 'duplicate' };
  }

  return { ok: true, value: numbers.sort((a, b) => a - b) };
}

const WHOLE_NUMBER = /^\d{1,9}$/;

/**
 * Parses a comma- or space-separated entry ("80, 100"). Every token must be digits only,
 * so blank and non-numeric input is rejected before any number conversion.
 */
export function parseOverBudgetThresholdsInput(text: string): OverBudgetThresholdsResult {
  const tokens = text
    .split(/[\s,;]+/)
    .map((token) => token.trim())
    .filter((token) => token !== '');
  if (tokens.length === 0) {
    return { ok: false, error: 'empty' };
  }
  if (tokens.some((token) => !WHOLE_NUMBER.test(token))) {
    return { ok: false, error: 'not_integer' };
  }

  return validateOverBudgetThresholds(tokens.map(Number));
}
