import type { UserId } from '@power-budget/core';
import type { TotpAuthenticator } from '../services/TotpAuthenticator.js';

export interface GetTotpStatusInput {
  readonly userId: UserId;
}

export interface GetTotpStatusOutput {
  readonly enabled: boolean;
}

/** Tells the settings screens whether 2FA is on, so they can offer set-up when it is off. */
export class GetTotpStatusUseCase {
  constructor(private readonly totp: TotpAuthenticator) {}

  async execute(input: GetTotpStatusInput): Promise<GetTotpStatusOutput> {
    return { enabled: await this.totp.isEnabled(input.userId) };
  }
}
