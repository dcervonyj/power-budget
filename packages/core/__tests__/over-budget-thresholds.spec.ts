import { describe, it, expect } from 'vitest';
import {
  parseOverBudgetThresholdsInput,
  validateOverBudgetThresholds,
} from '../src/logic/over-budget-thresholds.js';

describe('validateOverBudgetThresholds', () => {
  it.each([
    [
      [80, 100],
      [80, 100],
    ],
    [
      [150, 1, 50],
      [1, 50, 150],
    ],
    [[200], [200]],
  ])('accepts %j as %j', (input, expected) => {
    expect(validateOverBudgetThresholds(input)).toEqual({ ok: true, value: expected });
  });

  it.each([
    [[], 'empty'],
    [[1, 2, 3, 4], 'too_many'],
    [[80.5], 'not_integer'],
    [['80'], 'not_integer'],
    [null, 'not_integer'],
    [[Number.NaN], 'not_integer'],
    [[0], 'out_of_range'],
    [[201], 'out_of_range'],
    [[-5], 'out_of_range'],
    [[80, 80], 'duplicate'],
  ])('rejects %j with %s', (input, error) => {
    expect(validateOverBudgetThresholds(input)).toEqual({ ok: false, error });
  });
});

describe('parseOverBudgetThresholdsInput', () => {
  it('parses comma and space separated values, sorted', () => {
    expect(parseOverBudgetThresholdsInput('100, 50 80')).toEqual({
      ok: true,
      value: [50, 80, 100],
    });
  });

  it.each([
    ['', 'empty'],
    ['   ', 'empty'],
    [',', 'empty'],
    ['abc', 'not_integer'],
    ['80, x', 'not_integer'],
    ['80.5', 'not_integer'],
    ['1e2', 'not_integer'],
    ['-5', 'not_integer'],
    ['0x10', 'not_integer'],
    ['0', 'out_of_range'],
    ['250', 'out_of_range'],
    ['80 80', 'duplicate'],
    ['1 2 3 4', 'too_many'],
  ])('rejects "%s" with %s', (input, error) => {
    expect(parseOverBudgetThresholdsInput(input)).toEqual({ ok: false, error });
  });
});
