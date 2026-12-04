import { describe, expect, it } from 'vitest';
import en from '../../../../../../assets/locales/en/household.json';
import pl from '../../../../../../assets/locales/pl/household.json';
import ru from '../../../../../../assets/locales/ru/household.json';
import uk from '../../../../../../assets/locales/uk/household.json';

const OTHERS = { pl, ru, uk };

describe('household strings (AC5)', () => {
  it('has the same non-empty keys in en, uk, ru and pl', () => {
    const keys = Object.keys(en).sort();

    expect(keys).toHaveLength(Object.keys(en).length);
    expect(keys.length).toBeGreaterThan(40);
    for (const [name, messages] of Object.entries(OTHERS)) {
      expect({ name, keys: Object.keys(messages).sort() }).toEqual({ name, keys });
      expect(Object.values(messages).every((value) => value.trim() !== '')).toBe(true);
    }
  });

  it('keeps the placeholders of every message in every language', () => {
    for (const [name, messages] of Object.entries(OTHERS)) {
      for (const [key, value] of Object.entries(messages)) {
        const placeholders = (text: string): string[] => (text.match(/\{\w+\}/g) ?? []).sort();
        expect({ name, key, p: placeholders(value) }).toEqual({
          name,
          key,
          p: placeholders((en as Record<string, string>)[key] ?? ''),
        });
      }
    }
  });
});
