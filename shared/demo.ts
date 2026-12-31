// The live demo: names and shapes shared by the website and its server.
export const COMPANIES = [
  { name: 'Harbor Studio', slug: 'harbor-studio' },
  { name: 'Pine & Co', slug: 'pine-and-co' },
  { name: 'Juniper Dental', slug: 'juniper-dental' },
  { name: 'Copper Lane Cafe', slug: 'copper-lane-cafe' },
] as const;
export const PAYMENT = 10_000; // dollars of test money

/** One encryption each, asked for all at once: the host then spreads them over several computers. */
export type Part = 'ana' | 'ben' | 'join' | 'pay';
export type StepName = 'seal' | 'join' | 'pay' | 'claim';
/** What each step needs to have prepared, in this order. */
export const NEEDS: Record<StepName, Part[]> = { seal: ['ana', 'ben'], join: ['join'], pay: ['pay'], claim: [] };
export type Reader = 'ana' | 'ben' | 'client' | 'firm';

export type DemoError =
  | 'BAD_REQUEST' // the request makes no sense, or somebody changed it
  | 'EXPIRED' // the run is too old
  | 'TAKEN' // another visitor got these wallets first: start again with new ones
  | 'BUSY' // no wallets left, or today's limit is reached
  | 'TOO_MANY_REQUESTS'
  | 'SLOW' // sent, but not confirmed yet: asking for the same step again is safe
  | 'FAILED' // the network refused a transaction
  | 'NETWORK'; // the test network or Zama does not answer

export type DemoTx = { label: string; hash: string };
export type StartAnswer = { run: string; company: string; other: string };
export type PrepareAnswer = { prepared: string };
/** `compared`: how many sealed names the client was compared with, other visitors' included. */
export type StepAnswer = { run: string; txs: DemoTx[]; compared?: number };
export type OpenAnswer = { dollars: number };
