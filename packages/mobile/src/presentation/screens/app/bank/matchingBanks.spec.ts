import { describe, expect, it } from 'vitest';
import { matchingBanks } from './matchingBanks.js';

const BANKS = [
  { id: 'a', name: 'PKO Bank Polski', provider: 'enable_banking' as const },
  { id: 'b', name: 'mBank', provider: 'enable_banking' as const },
];

describe('matchingBanks', () => {
  it('matches the name ignoring case and surrounding spaces', () => {
    expect(matchingBanks(BANKS, '  MBA ').map((bank) => bank.id)).toEqual(['b']);
  });

  it('lists every bank for an empty search', () => {
    expect(matchingBanks(BANKS, '')).toHaveLength(2);
  });
});
