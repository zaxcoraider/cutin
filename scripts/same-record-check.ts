// Can anyone tell from the public record who won? Needs no key and no wallet: it only reads BNB Smart Chain testnet.
//   npm install && node scripts/same-record-check.ts         (WRITE=1 also saves docs/same-record-result.json)
//
// docs/same-record.json lists a fair test (see scripts/same-record.ts): four companies, each sealed first by a guesser and
// then by its real introducer, and five clients. A real introducer wins once and loses four times from the same place. A
// guesser is right once and still never wins. For each claim this reads every event, including every step of the
// encrypted calculation, replaces wallets and encrypted values by the role they play, and compares them all.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import {
  type Hex,
  type TransactionReceipt,
  createPublicClient,
  fallback,
  http,
  numberToHex,
  toEventSelector,
} from 'viem';

type Tx = { hash: Hex; gas: string };
type Run = {
  client: string;
  start: string;
  wallet: Hex;
  winner: number | null;
  guesser: number | null; // sealed the right company, but the client did not name them
  got: { batch: number; single: number }[];
  txs: Record<'join' | 'check' | 'pay' | 'claimBatch' | 'payAgain', Tx>;
  singles: Tx[];
  cashback: Tx;
};
type Test = { contract: Hex; token: Hex; introductions: string[]; introducers: Hex[]; runs: Run[] };
const test = JSON.parse(readFileSync(new URL('../docs/same-record.json', import.meta.url), 'utf8')) as Test;

// The other public addresses drop old transactions.
const urls = ['https://bsc-testnet-dataseed.bnbchain.org', 'https://bsc-prebsc-dataseed.bnbchain.org'];
const pub = createPublicClient({ transport: fallback(urls.map((u) => http(u, { retryCount: 4 }))) });
if ((await pub.getChainId()) !== 97) throw new Error('Not BSC testnet');

const word = (value: string | bigint) => BigInt(value).toString(16).padStart(64, '0');
type Log = TransactionReceipt['logs'][number];
/** Writes events down without names: wallets and numbers by their role, encrypted values in order of appearance. */
function fingerprint(logs: Log[], roles: Record<string, string>) {
  const values = new Map<string, string>();
  const say = (w: string) => {
    if (roles[w]) return roles[w];
    // An encrypted value: 21 random bytes, then its place, chain, type and version, which are public and kept.
    if (/[1-9a-f]/.test(w.slice(0, 12)) && /0{8,}610\d00$/.test(w)) {
      const id = values.get(w.slice(0, 42)) ?? `value${String(values.size + 1)}`;
      values.set(w.slice(0, 42), id);
      return `${id}:${w.slice(42)}`;
    }
    return w; // anything else is compared exactly as it is
  };
  const words = (hex: string) => (hex.slice(2).match(/.{1,64}/g) ?? []).map(say).join(' ');
  // The payer's own proof that its amount is well formed: random for every payment, so only its length is compared.
  const isProof = (l: Log) => l.topics[0] === INPUT;
  return logs.map((l) =>
    isProof(l)
      ? `input proof, ${String(l.data.length)} characters`
      : `${say(word(l.address))} ${l.topics.map(words).join(' ')} | ${words(l.data)}`,
  );
}
const CLAIMED = toEventSelector('Claimed(uint256,uint256,address,bytes32)');
const COMPARE = toEventSelector('FheEq(address,bytes32,bytes32,bytes1,bytes32)');
const INPUT: Hex = '0xdc370db33589e73371dc3ee42c789c003d336eefcb7c3f56fe0f51ae5b1d9702'; // VerifyInput
const common = (run: Run) => ({
  [word(test.contract)]: 'CutIn',
  [word(test.token)]: 'token',
  [word(run.wallet)]: 'client wallet',
});

const hashes = test.runs.flatMap((r) => [...Object.values(r.txs), ...r.singles, r.cashback].map((t) => t.hash));
const receipts = new Map<Hex, TransactionReceipt>();
for (let i = 0; i < hashes.length; i += 10)
  await Promise.all(
    hashes.slice(i, i + 10).map(async (hash) => receipts.set(hash, await pub.getTransactionReceipt({ hash }))),
  );
const of = (t: Tx) => {
  const receipt = receipts.get(t.hash);
  if (receipt?.status !== 'success') throw new Error(`Missing or failed: ${t.hash}`);
  return receipt;
};

/**
 * Zama's network counts its work per block, so the first encrypted transaction of a block pays 4 gas more than later
 * ones, whoever it is for. This adds the 4 back. Without it, winners and losers would both show two different fees.
 */
const EXECUTOR = '0x24f6bbcd97e2fe90e43cb9c32b89a9828d8ece08';
const isLater = new Map<Hex, boolean>();
const fee = (t: Tx) => String(of(t).gasUsed + (isLater.get(t.hash) ? 4n : 0n));
const feeTxs = test.runs.flatMap((r) => [...r.singles, r.cashback]);
for (let i = 0; i < feeTxs.length; i += 5)
  await Promise.all(
    feeTxs.slice(i, i + 5).map(async (t) => {
      const { blockNumber, transactionIndex } = of(t);
      const block = await pub.request<{ ReturnType: { transactionIndex: Hex; logs: { address: Hex }[] }[] }>({
        method: 'eth_getBlockReceipts',
        params: [numberToHex(blockNumber)],
      });
      const before = block.filter((b) => Number(b.transactionIndex) < transactionIndex);
      isLater.set(
        t.hash,
        before.some((b) => b.logs.some((l) => l.address.toLowerCase() === EXECUTOR)),
      );
    }),
  );

/** One thing the public can look at, once for every introducer and client. */
type Look = { place: number; won: boolean; guessed: boolean; text: string };
const looks: Record<string, Look[]> = {};
const add = (what: string, look: Look) => (looks[what] ??= []).push(look);
const firsts: string[] = [];
const cut = (logs: Log[], isEnd: (l: Log) => boolean) => {
  const parts: Log[][] = [[]];
  for (const l of logs) {
    parts[parts.length - 1].push(l);
    if (isEnd(l)) parts.push([]);
  }
  return parts.slice(0, -1);
};
for (const run of test.runs) {
  const batch = cut(of(run.txs.claimBatch).logs, (l) => l.topics[0] === CLAIMED);
  const all = of(run.txs.check).logs;
  // Two comparisons for each introduction: the company, then the introducer that the client named.
  const compares = all.flatMap((l, i) => (l.topics[0] === COMPARE ? [i] : []));
  const starts = compares.filter((_, i) => i % 2 === 0);
  const steps = starts[1] - starts[0];
  if (compares.length !== starts.length * 2 || starts.some((s, i) => i > 0 && s - starts[i - 1] !== steps))
    throw new Error('The comparison has other steps than expected');
  test.introducers.forEach((owner, place) => {
    const won = run.winner === place;
    const guessed = run.guesser === place;
    const roles = { ...common(run), [word(owner)]: 'introducer' };
    // Numbers in the event itself: which client and which introduction. Public anyway, and set before anyone won.
    const plain = (logs: Log[]) =>
      logs.map((l) => (l.topics[0] === CLAIMED ? { ...l, topics: [l.topics[0], l.topics[3]] as Log['topics'] } : l));
    const at = starts[Number(BigInt(test.introductions[place]) - BigInt(run.start))];
    add('Comparing the name', { place, won, guessed, text: fingerprint(all.slice(at, at + steps), roles).join('\n') });
    const text = fingerprint(plain(batch[place]), roles).join('\n');
    // The first private amount a wallet ever gets takes other steps, whoever wins. Client 0 was everyone's first.
    if (run === test.runs[0]) firsts.push(text);
    else add('Claim, all together', { place, won, guessed, text });
    const single = of(run.singles[place]);
    add('Claim, one by one', { place, won, guessed, text: fingerprint(plain(single.logs), roles).join('\n') });
    add('Network fee of a claim, in gas', { place, won, guessed, text: fee(run.singles[place]) });
  });
}
/** The same questions about the client: does the record show that somebody introduced it at all? */
const clients: Record<string, { won: boolean; text: string }[]> = {};
for (const run of test.runs) {
  const won = run.winner !== null;
  const roles = common(run);
  // The client's own number is replaced only where CutIn's events name the client. Anywhere else the same number means
  // something different: 5 is also Zama's code for a 64-bit number.
  const plain = (logs: Log[]) =>
    logs.map((l) =>
      l.address.toLowerCase() === test.contract.toLowerCase() && BigInt(l.topics[1] ?? -1) === BigInt(run.client)
        ? { ...l, topics: [l.topics[0], ...l.topics.slice(2)] as Log['topics'] }
        : l,
    );
  const put = (what: string, text: string) => (clients[what] ??= []).push({ won, text });
  put('Second payment', fingerprint(plain(of(run.txs.payAgain).logs), roles).join('\n'));
  put('Cashback', fingerprint(plain(of(run.cashback).logs), roles).join('\n'));
  put('Network fee of the cashback, in gas', fee(run.cashback));
}

const short = (text: string) =>
  text.length < 12 ? text : createHash('sha256').update(text).digest('hex').slice(0, 12);
const kinds = (list: { text: string }[]) => [...new Set(list.map((l) => short(l.text)))];
const rows: { what: string; winners: number; losers: number; guessers: number; steps: number; same: boolean }[] = [];
const report = (what: string, list: (Look | { won: boolean; text: string })[]) => {
  const winners = list.filter((l) => l.won);
  const losers = list.filter((l) => !l.won);
  const guessers = losers.filter((l) => 'guessed' in l && l.guessed).length;
  const same = kinds(list).length === 1;
  const steps = list[0].text.split('\n').length;
  rows.push({ what, winners: winners.length, losers: losers.length, guessers, steps, same });
  console.log(
    `${same ? 'SAME     ' : 'DIFFERENT'} ${what}: ${String(winners.length)} won, ${String(losers.length)} not${guessers ? ` (${String(guessers)} of them guessed right)` : ''}`,
  );
  if (!same) {
    console.log(`          won: ${kinds(winners).join(', ')}   not: ${kinds(losers).join(', ')}`);
    const [a, b] = [winners[0].text.split('\n'), losers[0].text.split('\n')];
    const at = a.findIndex((l, i) => l !== b[i]);
    console.log(`          first difference, step ${String(at + 1)}:\n            ${a[at]}\n            ${b[at]}`);
  }
};
for (const [what, list] of Object.entries(looks)) report(what, list);
for (const [what, list] of Object.entries(clients)) report(what, list);
const same = rows.every((r) => r.same);
// A check that never finds anything proves nothing. Here it has to find a difference that is really there.
const sees = firsts.every((f) => f !== looks['Claim, all together'][0].text);
console.log(`${sees ? 'WORKS    ' : 'BROKEN   '} control: a wallet's first amount ever is recognised as different`);
if (!sees) throw new Error('This check cannot see differences');
console.log(
  same ? '\nNothing in these public records shows who won.' : '\nSomething differs. Look at it before claiming it.',
);
if (process.env.WRITE === '1')
  writeFileSync(
    new URL('../docs/same-record-result.json', import.meta.url),
    `${JSON.stringify({ checkedAt: new Date().toISOString(), same, control: sees, rows }, null, 2)}\n`,
  );
process.exit(same ? 0 : 1);
