import { describe, expect, it } from 'vitest';
import { bankDisplayName } from './bankDisplayName.js';

describe('bankDisplayName', () => {
  it.each([
    ['PL:PKO Bank Polski', 'PKO Bank Polski'],
    ['PL:mBank', 'mBank'],
    ['wise', 'Wise'],
    ['PKO_BPKOPLPW', 'PKO_BPKOPLPW'],
  ])('shows %s as %s', (bankId, name) => {
    expect(bankDisplayName(bankId)).toBe(name);
  });
});
