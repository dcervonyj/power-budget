import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const LOCALES = ['en', 'pl', 'uk', 'ru'] as const;
const EXPECTED_KEYS = 22;

function read(locale: string): Record<string, string> {
  return JSON.parse(
    readFileSync(resolve(process.cwd(), `assets/locales/${locale}/categories.json`), 'utf8'),
  );
}

describe('categories strings', () => {
  it.each(LOCALES)('%s has the full key set', (locale) => {
    expect(Object.keys(read(locale)).sort()).toEqual(Object.keys(read('en')).sort());
    expect(Object.keys(read(locale))).toHaveLength(EXPECTED_KEYS);
  });

  it.each(['pl', 'uk', 'ru'] as const)('%s is translated, not copied from English', (locale) => {
    const en = read('en');
    const translated = read(locale);
    const sameAsEnglish = Object.keys(en).filter((key) => translated[key] === en[key]);

    expect(sameAsEnglish).toEqual([]);
  });

  it.each(LOCALES)('%s keeps the {name} placeholder of the edit label', (locale) => {
    expect(read(locale)['categories.editAria']).toContain('{name}');
  });
});
