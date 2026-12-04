import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

type Locale = 'en' | 'pl' | 'uk' | 'ru';

const LOCALES: readonly Locale[] = ['en', 'pl', 'uk', 'ru'];

/** The AUTH-003 keys of each app, by namespace file. */
const APPS: Readonly<Record<string, { dir: string; keys: Record<string, readonly string[]> }>> = {
  web: {
    dir: resolve(__dirname, '../../public/locales'),
    keys: {
      banks: ['bank.error.totpRequired', 'bank.error.totpRequired.action'],
      settings: [
        'settings.tab.security',
        'settings.security.title',
        'settings.security.status.on',
        'settings.security.status.off',
        'settings.security.setUp',
        'settings.security.loadFailed',
      ],
    },
  },
  mobile: {
    dir: resolve(__dirname, '../../../mobile/assets/locales'),
    keys: {
      banks: [
        'banks.outcome.requires_totp_enrollment',
        'banks.outcome.requires_totp_enrollment.action',
      ],
      settings: [
        'settings.security.title',
        'settings.security.status.on',
        'settings.security.status.off',
        'settings.security.setUp',
        'settings.security.loadFailed',
      ],
      shell: ['shell.title.totpEnrollment'],
    },
  },
};

function load(dir: string, locale: Locale, namespace: string): Record<string, string> {
  return JSON.parse(readFileSync(resolve(dir, locale, `${namespace}.json`), 'utf8'));
}

describe('AUTH-003 2FA entry strings in en, uk, ru and pl', () => {
  for (const [app, { dir, keys }] of Object.entries(APPS)) {
    for (const [namespace, ids] of Object.entries(keys)) {
      it(`${app} ${namespace}: all ${ids.length} keys are present and non-empty in every locale`, () => {
        for (const locale of LOCALES) {
          const catalog = load(dir, locale, namespace);
          const present = ids.filter((id) => (catalog[id] ?? '').trim() !== '');

          expect(present).toEqual(ids);
        }
      });

      it(`${app} ${namespace}: uk, ru and pl are translated, not copies of en`, () => {
        const en = load(dir, 'en', namespace);
        for (const locale of ['pl', 'uk', 'ru'] as const) {
          const catalog = load(dir, locale, namespace);
          const copied = ids.filter((id) => catalog[id] === en[id]);

          expect(copied).toEqual([]);
        }
      });
    }
  }

  it('says the same bank-connect message on web and mobile in en', () => {
    const web = load(APPS['web']?.dir ?? '', 'en', 'banks');
    const mobile = load(APPS['mobile']?.dir ?? '', 'en', 'banks');

    expect(mobile['banks.outcome.requires_totp_enrollment']).toBe(web['bank.error.totpRequired']);
  });
});
