import { describe, expect, it } from 'vitest';
import { BankPsuContextError } from '../../../domain/bank/errors.js';
import { buildPsuHeaders } from './EnableBankingPsuHeaders.js';

const CONTEXT = {
  'psu-ip-address': '203.0.113.7',
  'Psu-User-Agent': 'TestAgent/1.0',
  'Psu-Accept-Language': 'en',
};

describe('buildPsuHeaders', () => {
  it('sends nothing when the ASPSP requires none, even with a context', () => {
    expect(buildPsuHeaders([], CONTEXT)).toEqual({});
  });

  it('sends exactly the required headers, matching names case-insensitively', () => {
    expect(buildPsuHeaders(['Psu-Ip-Address', 'Psu-User-Agent'], CONTEXT)).toEqual({
      'Psu-Ip-Address': '203.0.113.7',
      'Psu-User-Agent': 'TestAgent/1.0',
    });
  });

  it('refuses a partial set: one missing required header fails the whole call', () => {
    expect(() => buildPsuHeaders(['Psu-Ip-Address', 'Psu-Referer'], CONTEXT)).toThrow(
      BankPsuContextError,
    );
  });

  it('refuses when headers are required but there is no context, or a value is blank', () => {
    expect(() => buildPsuHeaders(['Psu-Ip-Address'], undefined)).toThrow(BankPsuContextError);
    expect(() => buildPsuHeaders(['Psu-Ip-Address'], { 'Psu-Ip-Address': '  ' })).toThrow(
      BankPsuContextError,
    );
  });
});
