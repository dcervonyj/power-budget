import type { GoogleNonceStore } from '../../../domain/auth/ports.js';
import { GoogleSigninNotConfiguredError } from '../../../domain/auth/errors.js';

export interface GoogleSigninConfig {
  readonly enabled: boolean;
  /** The public OAuth client id the browser passes to Google; null when not configured. */
  readonly clientId: string | null;
}

/** What the browser needs before it shows the Google button: whether it is on, and a nonce. */
export class GoogleSigninChallengeUseCase {
  constructor(
    private readonly clientId: string | null,
    private readonly nonceStore: GoogleNonceStore,
  ) {}

  config(): GoogleSigninConfig {
    return { enabled: this.clientId !== null, clientId: this.clientId };
  }

  async issueNonce(): Promise<string> {
    if (this.clientId === null) {
      throw new GoogleSigninNotConfiguredError();
    }

    return this.nonceStore.issue();
  }
}
