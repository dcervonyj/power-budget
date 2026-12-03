import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { AccountDto } from '@power-budget/shared-app/contract';
import { apiClient, personalAccountsStore } from '../../../../composition.js';
import { renderWithProviders } from '../../../../test/renderWithProviders.js';
import { SettingsAccountsTab } from '../SettingsAccountsTab.js';

// Shapes copied from the API contract (AccountDto, GET /accounts).
const CARD: AccountDto = {
  id: '0b6f3c1e-7a52-4d0e-9d3b-2f1a4c5e6d70',
  kind: 'bank',
  name: 'Main card',
  currency: 'PLN',
  isPersonal: false,
  connectionId: '5d0f8f0a-3d0c-4b53-8a55-0c9b6d1e2f33',
  balance: { amountMinor: '150000', currency: 'PLN' },
  lastSyncedAt: '2026-12-01T10:00:00.000Z',
  createdAt: '2026-06-15T10:00:00.000Z',
};
const CASH: AccountDto = {
  id: '9c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f',
  kind: 'manual',
  name: 'Cash',
  currency: 'EUR',
  isPersonal: true,
  connectionId: null,
  balance: null,
  lastSyncedAt: null,
  createdAt: '2026-07-01T08:00:00.000Z',
};

const read = vi.spyOn(apiClient, 'get');
const write = vi.spyOn(apiClient, 'patch');

function answer(data: unknown): { status: number; data: unknown; headers: Record<string, string> } {
  return { status: 200, data, headers: {} };
}

function card(): HTMLInputElement {
  return screen.getByRole('checkbox', { name: 'Main card (PLN) is personal' });
}

function cash(): HTMLInputElement {
  return screen.getByRole('checkbox', { name: 'Cash (EUR) is personal' });
}

async function renderLoaded(): Promise<void> {
  renderWithProviders(<SettingsAccountsTab />);
  await waitFor(() => {
    expect(card()).not.toBeChecked();
  });
}

describe('SettingsAccountsTab (ACC-001)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    personalAccountsStore.resetSession();
    read.mockResolvedValue(answer([CARD, CASH]));
  });

  afterEach(cleanup);

  it('AC1: lists the own accounts with their personal mark', async () => {
    await renderLoaded();

    expect(cash()).toBeChecked();
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith('/accounts');
  });

  it('AC1: marks a shared account personal', async () => {
    write.mockResolvedValue(answer({ ...CARD, isPersonal: true }));
    await renderLoaded();

    fireEvent.click(card());

    await waitFor(() => {
      expect(card()).toBeChecked();
    });
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith(`/accounts/${CARD.id}`, { isPersonal: true });
  });

  it('AC1: shares a personal account again', async () => {
    write.mockResolvedValue(answer({ ...CASH, isPersonal: false }));
    await renderLoaded();

    fireEvent.click(cash());

    await waitFor(() => {
      expect(cash()).not.toBeChecked();
    });
    expect(write).toHaveBeenCalledWith(`/accounts/${CASH.id}`, { isPersonal: false });
  });

  it('keeps the stored mark and says so when the change is refused', async () => {
    write.mockRejectedValue(new Error('account_not_found'));
    await renderLoaded();

    fireEvent.click(card());

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save. Please try again.');
    expect(card()).not.toBeChecked();
    expect(card()).toBeEnabled();
  });

  it('says so when there are no accounts', async () => {
    read.mockResolvedValue(answer([]));

    renderWithProviders(<SettingsAccountsTab />);

    expect(await screen.findByRole('status')).toHaveTextContent('You have no accounts yet.');
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('offers a retry when the accounts cannot be loaded', async () => {
    read.mockRejectedValueOnce(new Error('network'));

    renderWithProviders(<SettingsAccountsTab />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your accounts.');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      expect(card()).not.toBeChecked();
    });
    expect(read).toHaveBeenCalledTimes(2);
  });
});
