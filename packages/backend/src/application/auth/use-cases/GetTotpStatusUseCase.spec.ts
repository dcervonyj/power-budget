import { describe, it, expect } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import { UserId } from '@power-budget/core';
import { GetTotpStatusUseCase } from './GetTotpStatusUseCase.js';
import type { TotpAuthenticator } from '../services/TotpAuthenticator.js';

const USER_ID = UserId.of('01900000-0000-7000-8000-000000000001');

describe('GetTotpStatusUseCase', () => {
  it('reports enabled when the authenticator says TOTP is enabled', async () => {
    const totp = createMock<TotpAuthenticator>();
    totp.isEnabled.mockResolvedValue(true);

    const out = await new GetTotpStatusUseCase(totp).execute({ userId: USER_ID });

    expect(out).toEqual({ enabled: true });
    expect(totp.isEnabled).toHaveBeenCalledWith(USER_ID);
  });

  it('reports disabled when TOTP is not enabled', async () => {
    const totp = createMock<TotpAuthenticator>();
    totp.isEnabled.mockResolvedValue(false);

    const out = await new GetTotpStatusUseCase(totp).execute({ userId: USER_ID });

    expect(out).toEqual({ enabled: false });
  });
});
