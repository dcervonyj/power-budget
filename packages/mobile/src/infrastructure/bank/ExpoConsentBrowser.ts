import * as WebBrowser from 'expo-web-browser';
import type { ConsentBrowser } from '../../application/bank/BankConnectionsStore.js';
import { CONSENT_RETURN_URL } from '../../application/bank/consentReturn.js';

/** Opens the bank's consent page in the system browser; it closes when the app deep link opens. */
export class ExpoConsentBrowser implements ConsentBrowser {
  async open(
    consentUrl: string,
  ): Promise<{ readonly kind: 'returned'; readonly url: string } | { readonly kind: 'closed' }> {
    const result = await WebBrowser.openAuthSessionAsync(consentUrl, CONSENT_RETURN_URL);

    return result.type === 'success' ? { kind: 'returned', url: result.url } : { kind: 'closed' };
  }
}
