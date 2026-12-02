import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { HouseholdNotificationSettingsDto } from '../household-notification-settings.dto.js';

async function failed(body: object): Promise<string[]> {
  const errors = await validate(plainToInstance(HouseholdNotificationSettingsDto, body));

  return errors.map((error) => error.property);
}

describe('HouseholdNotificationSettingsDto', () => {
  it.each([[[80, 100]], [[1]], [[1, 100, 200]]])('accepts %j', async (list) => {
    expect(await failed({ overBudgetThresholds: list })).toEqual([]);
  });

  it.each([
    [[]],
    [[1, 2, 3, 4]],
    [[0]],
    [[201]],
    [[80.5]],
    [['80']],
    [[null]],
    [null],
    ['80'],
    [undefined],
  ])('rejects %j', async (list) => {
    expect(await failed({ overBudgetThresholds: list })).toEqual(['overBudgetThresholds']);
  });
});
