import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { HouseholdNotificationSettingsDto } from '@power-budget/shared-app/contract';
import { householdsApi, overBudgetThresholdsStore } from '../../../../composition.js';
import { renderWithProviders } from '../../../../test/renderWithProviders.js';
import { SettingsNotificationsTab } from '../SettingsNotificationsTab.js';

// Shapes copied from the API contract (HouseholdNotificationSettingsDto).
const DEFAULTS: HouseholdNotificationSettingsDto = { overBudgetThresholds: [80, 100] };
const CHANGED: HouseholdNotificationSettingsDto = { overBudgetThresholds: [50, 120] };

const read = vi.spyOn(householdsApi, 'notificationSettings');
const write = vi.spyOn(householdsApi, 'saveNotificationSettings');

function httpError(status: number, code: string): Error {
  return Object.assign(new Error(code), { response: { status, data: { code } } });
}

function field(): HTMLInputElement {
  return screen.getByLabelText('Alert at (% of plan, up to 3, 1 to 200)');
}

async function renderLoaded(): Promise<void> {
  renderWithProviders(<SettingsNotificationsTab />);
  await waitFor(() => {
    expect(field()).toHaveValue('80, 100');
  });
}

describe('SettingsNotificationsTab (REQ-003B)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    overBudgetThresholdsStore.resetSession();
    read.mockResolvedValue(DEFAULTS);
    write.mockResolvedValue(CHANGED);
  });

  afterEach(cleanup);

  it('AC1/AC5: shows the saved thresholds, 80 and 100 by default', async () => {
    await renderLoaded();

    expect(read).toHaveBeenCalledTimes(1);
  });

  it('AC1: saves the edited thresholds and confirms', async () => {
    await renderLoaded();

    fireEvent.change(field(), { target: { value: '120 50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Saved!');
    });
    expect(write).toHaveBeenCalledWith([50, 120]);
    expect(field()).toHaveValue('50, 120');
  });

  it.each([
    ['', 'Enter at least one percentage.'],
    ['abc', 'Use whole numbers only, for example 80, 100.'],
    ['80.5', 'Use whole numbers only, for example 80, 100.'],
    ['0', 'Each percentage must be between 1 and 200.'],
    ['201', 'Each percentage must be between 1 and 200.'],
    ['80 80', 'Each percentage can appear only once.'],
    ['1 2 3 4', 'Enter at most 3 percentages.'],
  ])('AC2: "%s" is rejected with a message and nothing is sent', async (text, message) => {
    await renderLoaded();

    fireEvent.change(field(), { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(write).not.toHaveBeenCalled();
  });

  it('shows a message and keeps the entry when the API rejects the save', async () => {
    write.mockRejectedValue(httpError(422, 'invalid_over_budget_thresholds'));
    await renderLoaded();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Each percentage can appear only once.');
    });
  });

  it('tells a member that only the owner can change it', async () => {
    read.mockRejectedValue(httpError(403, 'household_owner_required'));

    renderWithProviders(<SettingsNotificationsTab />);

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Only the household owner can change this.',
    );
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('offers a retry when loading fails', async () => {
    read.mockRejectedValueOnce(httpError(500, ''));

    renderWithProviders(<SettingsNotificationsTab />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load the email alert settings.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      expect(field()).toHaveValue('80, 100');
    });
  });
});
