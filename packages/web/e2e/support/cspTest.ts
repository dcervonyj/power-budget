import { test as base, expect, type BrowserContext } from '@playwright/test';
import { STACK } from './stack.js';

/** One `securitypolicyviolation` event raised by a document of the web app. */
export interface CspViolation {
  readonly directive: string;
  readonly blockedUri: string;
  readonly documentUri: string;
  readonly sample: string;
}

interface CspFixtures {
  /** Every CSP violation the app's documents raised during the test. */
  readonly cspViolations: CspViolation[];
  /** `test.use({ allowCspViolations: true })` for a test that provokes a violation on purpose. */
  readonly allowCspViolations: boolean;
}

const REPORT_BINDING = '__pbReportCspViolation';

/**
 * Playwright `test` for the web app (SEC-001): any Content-Security-Policy violation raised by
 * a page of the app fails the test. The preview server of the e2e stack sends the same headers
 * as `dist/_headers` (Cloudflare Pages), so every journey also proves the production CSP.
 */
export const test = base.extend<CspFixtures>({
  allowCspViolations: [false, { option: true }],
  cspViolations: [
    async ({ context, allowCspViolations }, use) => {
      const violations: CspViolation[] = [];
      await recordViolations(context, violations);

      await use(violations);

      if (!allowCspViolations) {
        expect(violations, 'Content-Security-Policy violations raised by the app').toEqual([]);
      }
    },
    { auto: true },
  ],
});

export { expect };

async function recordViolations(context: BrowserContext, sink: CspViolation[]): Promise<void> {
  const appOrigin = new URL(STACK.webUrl).origin;
  await context.exposeBinding(REPORT_BINDING, (_source, violation: CspViolation) => {
    // Third-party frames (the Google button) enforce their own policy: not ours to judge.
    if (new URL(violation.documentUri).origin === appOrigin) {
      sink.push(violation);
    }
  });
  // Init scripts are injected by the browser driver, so the page CSP does not block them.
  await context.addInitScript((binding) => {
    document.addEventListener('securitypolicyviolation', (event) => {
      const report: unknown = Reflect.get(window, binding);
      if (typeof report === 'function') {
        report({
          directive: event.effectiveDirective,
          blockedUri: event.blockedURI,
          documentUri: event.documentURI,
          sample: event.sample,
        });
      }
    });
  }, REPORT_BINDING);
}

export type { APIRequestContext, APIResponse, Page, Route, TestInfo } from '@playwright/test';
