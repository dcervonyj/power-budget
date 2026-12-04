/** Letters that have no combining mark to strip, mapped to their plain form. */
const PLAIN_FORMS: Readonly<Record<string, string>> = {
  ł: 'l',
  đ: 'd',
  ø: 'o',
  ß: 'ss',
  æ: 'ae',
  œ: 'oe',
  ı: 'i',
};

/** Text for a search match: lower case, without accents, and without letters like ł or ø. */
export function foldForSearch(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[łđøßæœı]/g, plainFormOf);
}

function plainFormOf(letter: string): string {
  return PLAIN_FORMS[letter] ?? letter;
}
