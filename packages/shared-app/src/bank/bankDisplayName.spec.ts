import { describe, expect, it } from 'vitest';
import { bankDisplayName } from './bankDisplayName.js';

describe('bankDisplayName', () => {
  it.each([
    ['PL:PKO Bank Polski', 'PKO Bank Polski'],
    ['PL:mBank', 'mBank'],
    ['wise', 'Wise'],
    ['PKO_BPKOPLPW', 'PKO Bank Polski'],
    ['MBANK_BREXPLPW', 'mBank'],
    ['ING_INGBPLPW', 'ING Bank Śląski'],
    ['SANTANDER_WBKPPLPP', 'Santander Bank Polska'],
    ['WISE', 'Wise'],
    ['REVOLUT_REVOLT21', 'REVOLUT'],
    ['EXPIRING', 'EXPIRING'],
  ])('shows %s as %s', (bankId, name) => {
    expect(bankDisplayName(bankId)).toBe(name);
  });
});
