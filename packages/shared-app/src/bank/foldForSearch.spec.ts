import { describe, expect, it } from 'vitest';
import { foldForSearch } from './foldForSearch.js';

describe('foldForSearch', () => {
  it.each([
    ['ING Bank Śląski', 'ing bank slaski'],
    ['Łódź', 'lodz'],
    ['Đuro Đaković', 'duro dakovic'],
    ['Sparebank Øst', 'sparebank ost'],
    ['Straße', 'strasse'],
  ])('folds %s', (input, expected) => {
    expect(foldForSearch(input)).toBe(expected);
  });
});
