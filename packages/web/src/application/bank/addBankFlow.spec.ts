import { describe, expect, it } from 'vitest';
import { matchingBanks } from './addBankFlow.js';

const BANKS = [
  { id: 'a', name: 'ING Bank Śląski', provider: 'enable_banking' as const },
  { id: 'b', name: 'Bank Łódź', provider: 'enable_banking' as const },
  { id: 'c', name: 'mBank', provider: 'enable_banking' as const },
];

describe('matchingBanks', () => {
  it('finds names with accents and with ł from a plain search', () => {
    expect(matchingBanks(BANKS, 'slaski').map((bank) => bank.id)).toEqual(['a']);
    expect(matchingBanks(BANKS, 'lodz').map((bank) => bank.id)).toEqual(['b']);
  });
});
