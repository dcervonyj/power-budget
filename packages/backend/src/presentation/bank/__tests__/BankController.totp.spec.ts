import { describe, it, expect } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import { ForbiddenException } from '@nestjs/common';
import { HouseholdId, UserId } from '@power-budget/core';
import { BankController } from '../BankController.js';
import { InitiateBankConnectionUseCase } from '../../../application/bank/use-cases/InitiateBankConnectionUseCase.js';
import { TotpEnrollmentRequiredError } from '../../../domain/auth/errors.js';

const USER = {
  userId: UserId.of('01900000-0000-7000-8000-00000000000a'),
  householdId: HouseholdId.of('01900000-0000-7000-8000-0000000000a1'),
};

/**
 * The clients key off this exact body (web and mobile read `code` to show the set-up-2FA
 * prompt), so the wire shape is pinned here; the client specs use the same fixture.
 */
describe('BankController.initiateBankConnection without 2FA', () => {
  it('answers 403 with code requires_totp_enrollment and the enrol redirect hint', async () => {
    const initiate = createMock<InitiateBankConnectionUseCase>();
    initiate.execute.mockRejectedValue(new TotpEnrollmentRequiredError());
    const controller = new BankController(
      initiate,
      createMock(),
      createMock(),
      createMock(),
      createMock(),
      createMock(),
      createMock(),
      createMock(),
    );

    const failure = await controller
      .initiateBankConnection(
        { provider: 'enable_banking', bankId: 'PL:mBank', redirectUri: 'https://app.test/cb' },
        USER,
      )
      .catch((err: unknown) => err);

    if (!(failure instanceof ForbiddenException)) {
      throw new Error('expected a ForbiddenException');
    }
    expect(failure.getStatus()).toBe(403);
    expect(failure.getResponse()).toEqual({
      code: 'requires_totp_enrollment',
      redirectHint: '/auth/totp/enroll',
    });
  });
});
