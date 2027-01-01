// Test money for new visitors: names and shapes shared by the website and its server.
/** `gas` is a little test BNB. `money` is test dollars, once per wallet. `more` is for a wallet that spent them. */
export type HelpKind = 'gas' | 'money' | 'more';
/** A wallet with this much test BNB does not need more. Below it, a name and its deposit may not fit. */
export const ENOUGH_GAS = 1_200_000_000_000_000n; // 0.0012
export const TEST_DOLLARS = 20_000;
export type HelpError =
  | 'BAD_REQUEST'
  | 'TOO_MANY_REQUESTS'
  | 'ALREADY' // this wallet has enough
  | 'EMPTY' // our own test wallet is empty
  | 'TRY_AGAIN';
export type HelpAnswer = { hash: string };
