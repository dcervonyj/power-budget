import React from 'react';
import { FormattedMessage } from 'react-intl';
import { Link } from 'react-router-dom';
import policyMarkdown from '../../../../../../docs/mvp/legal/PRIVACY_POLICY.md?raw';
import { renderPolicyMarkdown } from './renderPolicyMarkdown.js';

const PAGE_STYLE: React.CSSProperties = {
  maxWidth: 820,
  margin: '0 auto',
  padding: 'var(--pb-glass-space-lg, 24px)',
  color: 'var(--pb-glass-fg)',
  lineHeight: 1.55,
};

/** Public page (no sign-in): the privacy policy, rendered from docs/mvp/legal/PRIVACY_POLICY.md. */
export function PrivacyPolicyScreen(): React.JSX.Element {
  return (
    <main style={PAGE_STYLE} data-testid="privacy-policy">
      <nav>
        <Link to="/login">
          <FormattedMessage id="legal.privacy.back" defaultMessage="Back to the app" />
        </Link>
      </nav>
      {renderPolicyMarkdown(policyMarkdown)}
    </main>
  );
}
