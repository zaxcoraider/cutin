/**
 * "10000", "10,000" or "10,000.50" in dollars -> units with 6 decimals. Undefined for anything else. "10,50", "1e4" and
 * "0x10" can be read in more than one way, and a payment can't be taken back, so the page never guesses.
 */
export function readAmount(text: string): bigint | undefined {
  const match = /^(\d{1,12}|\d{1,3}(?:,\d{3}){1,3})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return undefined;
  const [, whole, cents = ''] = match;
  return BigInt(whole.replaceAll(',', '')) * 1_000_000n + BigInt(cents.padEnd(2, '0')) * 10_000n;
}
