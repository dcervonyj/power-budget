import React, { useEffect, useState } from 'react';
import { Linking } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { authService } from '../../../infrastructure/index.js';
import { CODE_LENGTH } from './AuthParts.js';
import { TotpEnrollmentView, type TotpError, type TotpPhase } from './TotpEnrollmentView.js';

export interface TotpEnrollmentContainerProps {
  /** Where the user goes once the code is verified and 2FA is on. */
  readonly onDone: () => void;
}

/** TotpEnrollmentDto carries no recovery codes yet, so no recovery step is offered after verifying. */
const NO_RECOVERY_CODES: readonly string[] = [];

/** The enrolment flow shared by the pre-login stack and the logged-in stack. */
export function TotpEnrollmentContainer({
  onDone,
}: TotpEnrollmentContainerProps): React.JSX.Element {
  const [qrCodeUri, setQrCodeUri] = useState('');
  const [secret, setSecret] = useState('');
  const [code, setCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [phase, setPhase] = useState<TotpPhase>('loading');
  const [error, setError] = useState<TotpError | null>(null);

  useEffect(() => {
    void authService
      .enableTotp()
      .then(({ qrCodeUri: uri, secret: key }) => {
        setQrCodeUri(uri);
        setSecret(key);
        setPhase('qr');
      })
      .catch(() => {
        setPhase('qr');
        setError('setupFailed');
      });
  }, []);

  const openAuthenticator = (): void => {
    if (!qrCodeUri) {
      return;
    }
    void Linking.openURL(qrCodeUri).catch(() => {
      setError('noAuthenticator');
    });
  };

  const verify = async (): Promise<void> => {
    if (code.length !== CODE_LENGTH) {
      setError('codeInvalid');

      return;
    }

    setVerifying(true);
    setError(null);
    try {
      await authService.verifyTotp(code);
      onDone();
    } catch {
      setError('codeWrong');
    } finally {
      setVerifying(false);
    }
  };

  const copySecret = (): void => {
    void Clipboard.setStringAsync(secret);
  };
  const submit = (): void => {
    void verify();
  };
  const noop = (): void => undefined;

  return (
    <TotpEnrollmentView
      phase={phase}
      qrCodeUri={qrCodeUri}
      secret={secret}
      code={code}
      verifying={verifying}
      error={error}
      recoveryCodes={NO_RECOVERY_CODES}
      copied={false}
      onCodeChange={setCode}
      onCopySecret={copySecret}
      onOpenAuthenticator={openAuthenticator}
      onVerify={submit}
      onCopyCodes={noop}
      onDone={onDone}
    />
  );
}
