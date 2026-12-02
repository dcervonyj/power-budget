import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_OVER_BUDGET_THRESHOLDS, parseOverBudgetThresholdsInput } from '@power-budget/core';
import { readApiError } from '@power-budget/shared-app';
import type { HouseholdNotificationSettingsDto } from '@power-budget/shared-app/contract';
import { apiClient } from '../../../../infrastructure/index.js';
import type {
  OverBudgetThresholdsLoadState,
  OverBudgetThresholdsProps,
  OverBudgetThresholdsSaveError,
} from './settingsTypes.js';

const FORBIDDEN = 403;
const UNPROCESSABLE = 422;
const URL = '/households/notification-settings';

/** Household owner's over-budget email thresholds (REQ-003B): GET/PUT the settings, validated by the core validator before any request. */
export function useOverBudgetThresholds(): OverBudgetThresholdsProps {
  const [loadState, setLoadState] = useState<OverBudgetThresholdsLoadState>('loading');
  const [input, setInput] = useState(DEFAULT_OVER_BUDGET_THRESHOLDS.join(', '));
  // The newest text, so a save response can tell whether the field was edited while it was in flight.
  const latestInput = useRef(input);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<OverBudgetThresholdsSaveError | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoadState('loading');
    const sessionId = apiClient.sessionId;
    try {
      const settings = (await apiClient.get<HouseholdNotificationSettingsDto>(URL)).data;
      if (sessionId === apiClient.sessionId) {
        latestInput.current = settings.overBudgetThresholds.join(', ');
        setInput(latestInput.current);
        setLoadState('ready');
      }
    } catch (failure) {
      if (sessionId === apiClient.sessionId) {
        setLoadState(readApiError(failure).status === FORBIDDEN ? 'not_owner' : 'failed');
      }
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(): Promise<void> {
    const checked = parseOverBudgetThresholdsInput(input);
    if (!checked.ok) {
      setError(checked.error);

      return;
    }
    const sessionId = apiClient.sessionId;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const body: HouseholdNotificationSettingsDto = { overBudgetThresholds: [...checked.value] };
      const settings = (await apiClient.put<HouseholdNotificationSettingsDto>(URL, body)).data;
      if (sessionId === apiClient.sessionId) {
        if (latestInput.current === input) {
          latestInput.current = settings.overBudgetThresholds.join(', ');
          setInput(latestInput.current);
          setSaved(true);
        }
      }
    } catch (failure) {
      if (sessionId === apiClient.sessionId) {
        setError(errorOf(failure));
      }
    } finally {
      setSaving(false);
    }
  }

  return {
    loadState,
    input,
    saving,
    saved,
    error,
    onRetry: () => {
      void load();
    },
    onInputChange: (text) => {
      latestInput.current = text;
      setInput(text);
      setError(null);
      setSaved(false);
    },
    onSave: () => {
      void save();
    },
  };
}

function errorOf(failure: unknown): OverBudgetThresholdsSaveError {
  const { status } = readApiError(failure);
  if (status === FORBIDDEN) {
    return 'not_owner';
  }

  return status === UNPROCESSABLE ? 'duplicate' : 'save_failed';
}
