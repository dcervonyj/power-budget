import { describe, expect, it, vi } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import {
  OverBudgetThresholdsStore,
  type OverBudgetThresholdsApi,
} from './OverBudgetThresholdsStore.js';

function httpError(status: number): Error {
  return Object.assign(new Error('x'), { response: { status, data: { code: 'x' } } });
}

function makeStore(): {
  store: OverBudgetThresholdsStore;
  api: ReturnType<typeof createMock<OverBudgetThresholdsApi>>;
} {
  const api = createMock<OverBudgetThresholdsApi>();
  api.notificationSettings.mockResolvedValue({ overBudgetThresholds: [80, 100] });
  api.saveNotificationSettings.mockResolvedValue({ overBudgetThresholds: [50, 120] });

  return { store: new OverBudgetThresholdsStore(api), api };
}

describe('OverBudgetThresholdsStore', () => {
  it('starts at 80 and 100 and loads the saved list', async () => {
    const { store, api } = makeStore();
    api.notificationSettings.mockResolvedValue({ overBudgetThresholds: [30, 90] });
    expect(store.input).toBe('80, 100');

    await store.load();

    expect(store.loadState).toBe('ready');
    expect(store.input).toBe('30, 90');
  });

  it('marks a 403 as not owner and any other failure as failed', async () => {
    const { store, api } = makeStore();
    api.notificationSettings.mockRejectedValueOnce(httpError(403));
    await store.load();
    expect(store.loadState).toBe('not_owner');

    api.notificationSettings.mockRejectedValueOnce(httpError(500));
    await store.load();
    expect(store.loadState).toBe('failed');
  });

  it('validates before sending: blank and non-numeric text never reach the API', async () => {
    const { store, api } = makeStore();
    for (const text of ['', ' ', 'abc', '80, x', '1e2', '0', '201', '5 5']) {
      store.setInput(text);
      await store.save();
      expect(store.saveError).not.toBeNull();
    }

    expect(api.saveNotificationSettings).not.toHaveBeenCalled();
  });

  it('sends the sorted list and shows what the API returns', async () => {
    const { store, api } = makeStore();
    store.setInput('120, 50');

    await store.save();

    expect(api.saveNotificationSettings).toHaveBeenCalledWith([50, 120]);
    expect(store.justSaved).toBe(true);
    expect(store.input).toBe('50, 120');
  });

  it('maps 422 to duplicate, 403 to not_owner, others to save_failed', async () => {
    const { store, api } = makeStore();
    for (const [status, expected] of [
      [422, 'duplicate'],
      [403, 'not_owner'],
      [500, 'save_failed'],
    ] as const) {
      api.saveNotificationSettings.mockRejectedValueOnce(httpError(status));
      await store.save();
      expect(store.saveError).toBe(expected);
    }
  });

  it('F3: keeps an edit typed while the save was in flight', async () => {
    const { store, api } = makeStore();
    const resolveSave: { current: (v: { overBudgetThresholds: number[] }) => void } = {
      current: () => undefined,
    };
    api.saveNotificationSettings.mockReturnValue(
      new Promise<{ overBudgetThresholds: number[] }>((resolve) => {
        resolveSave.current = resolve;
      }),
    );
    store.setInput('50, 120');

    const saving = store.save();
    store.setInput('50, 120, 150');
    resolveSave.current({ overBudgetThresholds: [50, 120] });
    await saving;

    expect(store.input).toBe('50, 120, 150');
    expect(store.saved).toEqual([50, 120]);
    expect(store.justSaved).toBe(false);
  });

  it('drops a late answer after the session ended', async () => {
    const { store, api } = makeStore();
    const late = vi.fn();
    api.notificationSettings.mockImplementation(async () => {
      late();

      return { overBudgetThresholds: [10] };
    });
    const pending = store.load();
    store.resetSession();
    await pending;

    expect(store.loadState).toBe('idle');
    expect(store.input).toBe('80, 100');
  });
});
