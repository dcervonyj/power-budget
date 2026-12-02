/** Minor-unit exponent per ISO 4217 code, as stored in the `currencies` table. */
export type CurrencyExponents = ReadonlyMap<string, number>;

/** Where the exponents come from; the connector asks once per fetch, so a source caches. */
export interface CurrencyExponentSource {
  load(): Promise<CurrencyExponents>;
}
