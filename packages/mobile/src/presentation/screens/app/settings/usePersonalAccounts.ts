import { useCallback, useEffect, useState } from 'react';
import type { AccountDto } from '@power-budget/shared-app/contract';
import { httpAccountsApi } from '../../../../infrastructure/accounts/AccountsApi.js';
import { apiClient } from '../../../../infrastructure/index.js';
import type { PersonalAccountsLoadState, PersonalAccountsProps } from './settingsTypes.js';

/** The caller's own accounts and their "personal" mark (ACC-001): GET /accounts, PATCH /accounts/:id. */
export function usePersonalAccounts(): PersonalAccountsProps {
  const [loadState, setLoadState] = useState<PersonalAccountsLoadState>('loading');
  const [accounts, setAccounts] = useState<readonly AccountDto[]>([]);
  const [savingIds, setSavingIds] = useState<readonly string[]>([]);
  const [saveFailed, setSaveFailed] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    setLoadState('loading');
    const sessionId = apiClient.sessionId;
    try {
      const loaded = await httpAccountsApi.accounts();
      if (sessionId === apiClient.sessionId) {
        setAccounts(loaded);
        setLoadState('ready');
      }
    } catch {
      if (sessionId === apiClient.sessionId) {
        setLoadState('failed');
      }
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function change(accountId: string, isPersonal: boolean): Promise<void> {
    if (savingIds.includes(accountId)) {
      return;
    }
    const sessionId = apiClient.sessionId;
    setSavingIds((ids) => [...ids, accountId]);
    setSaveFailed(false);
    try {
      const saved = await httpAccountsApi.setPersonal(accountId, isPersonal);
      if (sessionId === apiClient.sessionId) {
        setAccounts((current) =>
          current.map((account) => (account.id === saved.id ? saved : account)),
        );
      }
    } catch {
      if (sessionId === apiClient.sessionId) {
        setSaveFailed(true);
      }
    } finally {
      setSavingIds((ids) => ids.filter((id) => id !== accountId));
    }
  }

  return {
    loadState,
    accounts,
    savingIds,
    saveFailed,
    onRetry: () => {
      void load();
    },
    onChange: (accountId, isPersonal) => {
      void change(accountId, isPersonal);
    },
  };
}
