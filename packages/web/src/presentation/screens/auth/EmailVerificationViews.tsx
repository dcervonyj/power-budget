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

export type VerifyEmailStage = 'password' | 'verified' | 'expired' | 'failed';

export interface CheckEmailViewProps {
  readonly email: string;
  readonly loading: boolean;
  readonly resent: boolean;
  readonly tooManyAttempts: boolean;
  readonly resendFailed: boolean;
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
        {props.resendFailed && <ResendFailedNotice />}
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
  readonly password: string;
  readonly wrongPassword: boolean;
  readonly loading: boolean;
  readonly resent: boolean;
  readonly tooManyAttempts: boolean;
  readonly resendFailed: boolean;
  readonly onEmailChange: (value: string) => void;
  readonly onPasswordChange: (value: string) => void;
  readonly onVerifySubmit: (event: React.FormEvent) => void;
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
      {props.stage === 'password' && <PasswordBody {...props} />}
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

/**
 * The link alone does not verify (AUTH-002, pre-hijack): the registrant confirms with the
 * password chosen at registration, so someone who registered another person's address cannot
 * be made its verified owner by that person opening the mail.
 */
function PasswordBody(props: VerifyEmailViewProps): React.JSX.Element {
  const intl = useIntl();

  return (
    <form onSubmit={props.onVerifySubmit} style={AUTH_FORM_STYLE}>
      <AuthStatus>
        <FormattedMessage
          id="screen.verifyEmail.passwordPrompt"
          defaultMessage="Enter the password you chose when you registered to confirm your email."
        />
      </AuthStatus>
      <Input
        id="verify-email-password"
        type="password"
        label={intl.formatMessage({
          id: 'screen.register.password.label',
          defaultMessage: 'Password',
        })}
        value={props.password}
        onChange={props.onPasswordChange}
      />
      {props.wrongPassword && (
        <AuthNotice
          message={
            <FormattedMessage
              id="screen.verifyEmail.wrongPassword"
              defaultMessage="That password is not right. Try again."
            />
          }
        />
      )}
      <Button type="submit" loading={props.loading}>
        <FormattedMessage id="screen.verifyEmail.submit" defaultMessage="Verify email" />
      </Button>
    </form>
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
        {props.resendFailed && <ResendFailedNotice />}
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

function ResendFailedNotice(): React.JSX.Element {
  return (
    <AuthNotice
      message={
        <FormattedMessage
          id="screen.checkEmail.resendFailed"
          defaultMessage="We could not send the email. Check your connection and try again in a moment."
        />
      }
    />
  );
}
