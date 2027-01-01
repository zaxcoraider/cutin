// A browser wallet can speed up or cancel a transaction. Then another one takes its number, and the one that the page
// waits for never arrives. This finds out which it was.
import type { Hex, TransactionReceipt } from 'viem';

export type Waiting = {
  address: Hex;
  hash: Hex;
  /** The transaction's number in the wallet. */
  nonce: number;
  /** True when the network showed the transaction itself. Before that, the number is only our guess. */
  isSure: boolean;
  to: Hex;
  data: Hex;
  /** It was sent after this block. */
  since: bigint;
};
type Tx = { hash: Hex; from: Hex; to: Hex | null; nonce: number; input: Hex };
export type Net = {
  receipt: (hash: Hex) => Promise<TransactionReceipt | undefined>;
  /** How many transactions of this wallet are confirmed. */
  count: (address: Hex) => Promise<number>;
  newestBlock: () => Promise<bigint>;
  /** All transactions of one block. */
  block: (number: bigint) => Promise<Tx[]>;
  pause: () => Promise<unknown>;
};
export type Outcome =
  | { what: 'waiting' }
  | { what: 'done'; receipt: TransactionReceipt } // ours, or the same one sent again with a higher fee
  | { what: 'cancelled' } // something else took its number, so ours can never count
  | { what: 'unknown' }; // its number is used, but we can't see by what

const MOST_BLOCKS = 600; // about five minutes
const AT_ONCE = 10;
const same = (a: string | null, b: string) => a?.toLowerCase() === b.toLowerCase();

export async function whatHappened(net: Net, tx: Waiting): Promise<Outcome> {
  const now = await net.receipt(tx.hash);
  if (now) return { what: 'done', receipt: now };
  if ((await net.count(tx.address)) <= tx.nonce) return { what: 'waiting' };
  // Nodes can be slightly behind each other, so its receipt gets a few more chances.
  for (let i = 0; i < 3; i++) {
    await net.pause();
    const receipt = await net.receipt(tx.hash);
    if (receipt) return { what: 'done', receipt };
  }
  const newest = await net.newestBlock();
  const numbers: bigint[] = [];
  for (let n = tx.since; n <= newest && numbers.length < MOST_BLOCKS; n++) numbers.push(n);
  for (let i = 0; i < numbers.length; i += AT_ONCE) {
    const blocks = await Promise.all(numbers.slice(i, i + AT_ONCE).map(net.block));
    const mine = blocks.flat().filter((t) => same(t.from, tx.address));
    // The sealed data is different every time, so the same data means the same action.
    const again = mine.find((t) => same(t.to, tx.to) && same(t.input, tx.data));
    const receipt = again && (await net.receipt(again.hash));
    if (receipt) return { what: 'done', receipt };
    if (tx.isSure && !again && mine.some((t) => t.nonce === tx.nonce)) return { what: 'cancelled' };
  }
  return { what: 'unknown' };
}
