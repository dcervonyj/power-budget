import { makeAutoObservable } from 'mobx';
import {
  DEFAULT_OVER_BUDGET_THRESHOLDS,
  parseOverBudgetThresholdsInput,
  type OverBudgetThresholdsError,
} from '@power-budget/core';
import { readApiError, type HouseholdsApi } from '@power-budget/shared-app';

export type OverBudgetThresholdsApi = Pick<
  HouseholdsApi,
  'notificationSettings' | 'saveNotificationSettings'
>;

export type OverBudgetThresholdsLoadState = 'idle' | 'loading' | 'ready' | 'not_owner' | 'failed';

export type OverBudgetThresholdsSaveError = OverBudgetThresholdsError | 'not_owner' | 'save_failed';

const FORBIDDEN = 403;
const UNPROCESSABLE = 422;

/**
 * The household owner's over-budget email thresholds (REQ-003B). The owner types the levels
 * as text ("80, 100"); the text is checked with the shared validator before any request, so
 * an invalid entry never reaches the API.
 */
export class OverBudgetThresholdsStore {
  loadState: OverBudgetThresholdsLoadState = 'idle';
  input: string = DEFAULT_OVER_BUDGET_THRESHOLDS.join(', ');
  saved: readonly number[] = DEFAULT_OVER_BUDGET_THRESHOLDS;
  isSaving = false;
  saveError: OverBudgetThresholdsSaveError | null = null;
  justSaved = false;

  private readonly api: OverBudgetThresholdsApi;
  /** Bumped when the session ends, so a late answer for the previous user is dropped. */
  private session = 0;

  constructor(api: OverBudgetThresholdsApi) {
    this.api = api;
    makeAutoObservable<OverBudgetThresholdsStore, 'api' | 'session'>(this, {
      api: false,
      session: false,
    });
  }

  async load(): Promise<void> {
    const session = this.session;
    this.loadState = 'loading';
    try {
      const settings = await this.api.notificationSettings();
      if (session === this.session) {
        this.applySaved(settings.overBudgetThresholds);
        this.loadState = 'ready';
      }
    } catch (error) {
      if (session === this.session) {
        this.loadState = readApiError(error).status === FORBIDDEN ? 'not_owner' : 'failed';
      }
    }
  }

  setInput(text: string): void {
    this.input = text;
    this.saveError = null;
    this.justSaved = false;
  }

  async save(): Promise<void> {
    const checked = parseOverBudgetThresholdsInput(this.input);
    if (!checked.ok) {
      this.saveError = checked.error;

      return;
    }
    const session = this.session;
    const sent = this.input;
    this.isSaving = true;
    this.saveError = null;
    this.justSaved = false;
    try {
      const settings = await this.api.saveNotificationSettings(checked.value);
      if (session === this.session) {
        this.applySavedKeepingNewerEdit(settings.overBudgetThresholds, sent);
      }
    } catch (error) {
      if (session === this.session) {
        this.saveError = this.errorOf(error);
      }
    } finally {
      if (session === this.session) {
        this.isSaving = false;
      }
    }
  }

  resetSession(): void {
    this.session += 1;
    this.loadState = 'idle';
    this.input = DEFAULT_OVER_BUDGET_THRESHOLDS.join(', ');
    this.saved = DEFAULT_OVER_BUDGET_THRESHOLDS;
    this.isSaving = false;
    this.saveError = null;
    this.justSaved = false;
  }

  /** An edit typed while the save was in flight stays in the field; only an untouched field shows the saved list. */
  private applySavedKeepingNewerEdit(thresholds: readonly number[], sent: string): void {
    this.saved = thresholds;
    if (this.input === sent) {
      this.input = thresholds.join(', ');
      this.justSaved = true;
    }
  }

  private applySaved(thresholds: readonly number[]): void {
    this.saved = thresholds;
    this.input = thresholds.join(', ');
  }

  private errorOf(error: unknown): OverBudgetThresholdsSaveError {
    const { status } = readApiError(error);
    if (status === FORBIDDEN) {
      return 'not_owner';
    }

    return status === UNPROCESSABLE ? 'duplicate' : 'save_failed';
  }
}
