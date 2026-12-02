import React from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { Button, Input } from '../../components/index.js';
import {
  AUTH_FORM_STYLE,
  AuthHeading,
  AuthLink,
  AuthLinks,
  AuthNotice,
  AuthStatus,
} from './AuthParts.js';

export type VerifyEmailStage = 'verifying' | 'verified' | 'expired' | 'failed';

export interface CheckEmailViewProps {
  readonly email: string;
  readonly loading: boolean;
  readonly resent: boolean;
  readonly tooManyAttempts: boolean;
  readonly linkState?: unknown;
  readonly onResend: () => void;
}

/** Shown after registering: the account stays locked until the emailed link is opened. */
export function CheckEmailView(props: CheckEmailViewProps): React.JSX.Element {
  return (
    <div>
      <AuthHeading
        title={<FormattedMessage id="screen.checkEmail.title" defaultMessage="Check your email" />}
        subtitle={
          <FormattedMessage
            id="screen.checkEmail.body"
            defaultMessage="We sent a verification link to {email}. Open it to activate your account, then log in."
            values={{ email: props.email }}
          />
        }
      />
      <div style={AUTH_FORM_STYLE}>
        {props.resent && <ResentStatus />}
        {props.tooManyAttempts && <TooManyNotice />}
        <Button type="button" variant="secondary" loading={props.loading} onClick={props.onResend}>
          <FormattedMessage id="screen.checkEmail.resend" defaultMessage="Resend the email" />
        </Button>
      </div>
      <AuthLinks>
        <AuthLink to="/login" state={props.linkState}>
          <FormattedMessage id="screen.checkEmail.loginLink" defaultMessage="Back to log in" />
        </AuthLink>
      </AuthLinks>
    </div>
  );
}

export interface VerifyEmailViewProps {
  readonly stage: VerifyEmailStage;
  readonly email: string;
  readonly loading: boolean;
  readonly resent: boolean;
  readonly tooManyAttempts: boolean;
  readonly onEmailChange: (value: string) => void;
  readonly onResendSubmit: (event: React.FormEvent) => void;
}

/** The result of opening the emailed link: verified, or a clear expired/used message. */
export function VerifyEmailView(props: VerifyEmailViewProps): React.JSX.Element {
  return (
    <div>
      <AuthHeading
        title={
          <FormattedMessage id="screen.verifyEmail.title" defaultMessage="Email verification" />
        }
      />
      {props.stage === 'verifying' && (
        <AuthStatus>
          <FormattedMessage
            id="screen.verifyEmail.verifying"
            defaultMessage="Verifying your email…"
          />
        </AuthStatus>
      )}
      {props.stage === 'verified' && <VerifiedBody />}
      {props.stage === 'failed' && (
        <AuthNotice
          message={
            <FormattedMessage
              id="screen.verifyEmail.failed"
              defaultMessage="Something went wrong. Please try again."
            />
          }
        />
      )}
      {props.stage === 'expired' && <ExpiredBody {...props} />}
    </div>
  );
}

function VerifiedBody(): React.JSX.Element {
  return (
    <>
      <AuthStatus>
        <FormattedMessage
          id="screen.verifyEmail.success"
          defaultMessage="Your email is verified. You can log in now."
        />
      </AuthStatus>
      <AuthLinks>
        <AuthLink to="/login">
          <FormattedMessage id="screen.verifyEmail.loginLink" defaultMessage="Log in" />
        </AuthLink>
      </AuthLinks>
    </>
  );
}

function ExpiredBody(props: VerifyEmailViewProps): React.JSX.Element {
  const intl = useIntl();

  return (
    <>
      <AuthNotice
        message={
          <FormattedMessage
            id="screen.verifyEmail.expired"
            defaultMessage="This link has expired or was already used. Request a new one below."
          />
        }
      />
      <form onSubmit={props.onResendSubmit} style={AUTH_FORM_STYLE}>
        <Input
          id="verify-email-resend"
          type="email"
          label={intl.formatMessage({
            id: 'screen.register.email.label',
            defaultMessage: 'Email',
          })}
          value={props.email}
          onChange={props.onEmailChange}
        />
        {props.resent && <ResentStatus />}
        {props.tooManyAttempts && <TooManyNotice />}
        <Button type="submit" loading={props.loading}>
          <FormattedMessage id="screen.checkEmail.resend" defaultMessage="Resend the email" />
        </Button>
      </form>
    </>
  );
}

function ResentStatus(): React.JSX.Element {
  return (
    <AuthStatus>
      <FormattedMessage
        id="screen.checkEmail.resent"
        defaultMessage="If the account is still waiting for verification, we sent a new link."
      />
    </AuthStatus>
  );
}

function TooManyNotice(): React.JSX.Element {
  return (
    <AuthNotice
      message={
        <FormattedMessage
          id="auth.error.tooManyAttempts"
          defaultMessage="Too many attempts. Please wait a few minutes and try again."
        />
      }
    />
  );
}
