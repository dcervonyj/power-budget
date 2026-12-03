import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { MjmlTemplateRenderer } from '../MjmlTemplateRenderer.js';
import { SUBJECT_BY_KIND } from '../workers/DispatchNotificationProcessor.js';

const TEMPLATE_DIR = join(__dirname, '..', 'templates');
const LOCALES = ['en', 'pl', 'uk', 'ru'];

describe('MjmlTemplateRenderer', () => {
  const renderer = new MjmlTemplateRenderer(TEMPLATE_DIR);

  it('HTML-escapes interpolated values', async () => {
    const html = await renderer.render('weekly_digest', 'en', {
      name: '<script>alert("x")</script>',
      planName: `Tom & Jerry's <b>plan</b>`,
      totalSpent: '10,00 zł',
      totalPlanned: '20,00 zł',
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
    });

    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
    expect(html).toContain('Tom &amp; Jerry&#39;s &lt;b&gt;plan&lt;/b&gt;');
  });

  it.each(LOCALES)(
    'renders the magic_link template in %s with the sign-in link',
    async (locale) => {
      const link = 'https://power-budget.pages.dev/auth/magic-link?token=abc123&x=1';

      const html = await renderer.render('magic_link', locale, { link });

      expect(html).toContain(
        'href="https://power-budget.pages.dev/auth/magic-link?token=abc123&amp;x=1"',
      );
      expect(html).not.toContain('{{');
    },
  );

  it.each(LOCALES)(
    'renders the email_verification template in %s with the verification link',
    async (locale) => {
      const link = 'https://power-budget.pages.dev/auth/verify-email?token=abc123&x=1';

      const html = await renderer.render('email_verification', locale, { link });

      expect(html).toContain(
        'href="https://power-budget.pages.dev/auth/verify-email?token=abc123&amp;x=1"',
      );
      expect(html).not.toContain('{{');
    },
  );

  it.each(LOCALES)(
    'renders the household_invite template in %s with the link, inviter and household',
    async (locale) => {
      const link = 'https://power-budget.pages.dev/invite/accept?token=abc123';

      const html = await renderer.render('household_invite', locale, {
        link,
        inviterName: 'Ann <owner>',
        householdName: 'Ann & Bob',
      });

      expect(html).toContain(`href="${link}"`);
      expect(html).toContain('Ann &lt;owner&gt;');
      expect(html).toContain('Ann &amp; Bob');
      expect(html).not.toContain('{{');
    },
  );

  it.each(LOCALES)(
    'renders the sync_missed template in %s with the connection and the window',
    async (locale) => {
      const html = await renderer.render('sync_missed', locale, {
        name: 'Ann <owner>',
        connectionName: 'PKO & Co',
        windowHours: '24',
      });

      expect(html).toContain('Ann &lt;owner&gt;');
      expect(html).toContain('<strong>PKO &amp; Co</strong>');
      expect(html).toMatch(/<strong>24 [^<]+<\/strong>/);
      expect(html).not.toContain('{{');
    },
  );

  it('ships a template in every locale for every notification kind', () => {
    const files = readdirSync(TEMPLATE_DIR);
    const expected = Object.keys(SUBJECT_BY_KIND).flatMap((kind) =>
      LOCALES.map((locale) => `${kind}.${locale}.mjml`),
    );

    expect(files).toEqual(expect.arrayContaining(expected));
  });

  it.each(readdirSync(TEMPLATE_DIR).filter((file) => file.endsWith('.mjml')))(
    'renders %s without MJML errors',
    async (file) => {
      const [kind = '', locale = ''] = file.split('.');

      await expect(renderer.render(kind, locale, {})).resolves.toContain('<html');
    },
  );
});
