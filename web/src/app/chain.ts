// Reads the network and sends transactions. Every transaction is written down in this browser before it is sent, so a
// refresh or a closed tab can pick it up again instead of sending it twice.
import {
  type Hex,
  type TransactionReceipt,
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  decodeErrorResult,
  fallback,
  http,
  keccak256,
} from 'viem';

import { type Waiting, whatHappened } from '../../../shared/replaced.js';
import { CUTIN, RPCS, TOKEN, chain, cutInAbi, here, tokenAbi } from './config.js';
import { PRIVATE } from './private.js';
import { load, save } from './store.js';
import { type Wallet, chainOf, mayUse } from './wallet.js';

// Through Nym every call is slow, so many small reads travel as one, and private.ts sets the time limits.
export const viaNym = { batch: { wait: 20 }, timeout: 300_000, retryCount: 0 };
export const pub = createPublicClient({
  chain,
  transport: fallback(
    RPCS.map((url) => http(url, PRIVATE ? viaNym : {})),
    PRIVATE ? { retryCount: 1 } : {},
  ),
});
/** How long to keep asking, in milliseconds. */
const patience = (direct: number, nym: number) => (PRIVATE ? nym : direct);
export const cutIn = { address: CUTIN, abi: cutInAbi } as const;

export type Problem =
  | 'REJECTED' // the visitor said no in their wallet
  | 'NO_GAS'
  | 'WRONG_NETWORK'
  | 'NETWORK'
  | 'NOT_ALLOWED' // the visitor's wallet does not let this page use the account
  | 'UNSTEADY' // the wallet's signature can't be used to make a private wallet
  | 'WALLET' // the visitor's own wallet gave an error; `detail` is what it said
  | 'SLOW' // sent, not confirmed yet
  | 'FAILED' // refused by the contract; `detail` names the reason
  | 'BUSY' // another tab is sending
  | 'UNSURE' // the page closed while the wallet was asking
  | 'CANCELLED' // replaced in the visitor's wallet, so it never counted
  | 'NO_STORAGE'
  | 'UNREADABLE' // Zama did not open a sealed amount
  | 'UNSEALED'; // encrypting did not work
export class AppError extends Error {
  readonly code: Problem;
  readonly detail?: string;
  constructor(code: Problem, detail?: string) {
    super(code);
    this.code = code;
    this.detail = detail;
  }
}

/** Turns viem's and the wallets' many errors into one of ours. */
export function problemOf(error: unknown): AppError {
  if (error instanceof AppError) return error;
  const text = String(error);
  if (error instanceof BaseError) {
    const revert = error.walk((e) => e instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) return new AppError('FAILED', revert.data?.errorName);
    const data = (error.walk((e) => typeof (e as { data?: unknown }).data === 'string') as { data?: Hex } | null)?.data;
    if (data && data.length >= 10) {
      try {
        return new AppError('FAILED', decodeErrorResult({ abi: cutInAbi, data }).errorName);
      } catch {
        return new AppError('FAILED');
      }
    }
  }
  if (/user rejected|user denied|rejected the request|\b4001\b/i.test(text)) return new AppError('REJECTED');
  if (/insufficient funds|out ?of ?funds|exceeds the balance|gas required exceeds/i.test(text))
    return new AppError('NO_GAS');
  if (/revert/i.test(text)) return new AppError('FAILED');
  return new AppError('NETWORK');
}

/**
 * The wallet refused before sending anything, because this page may not use the account. Most wallets say 4100. MetaMask's
 * phone app says -32602 about an "Ethereum address" when the page has just added the network: it then knows the network but
 * not which account may be used there (https://github.com/MetaMask/metamask-mobile/issues/40127).
 */
export const isNotAllowed = (error: unknown) => {
  const refused = (e: unknown) => {
    const { code, message } = e as { code?: unknown; message?: unknown };
    return (
      code === 4100 || (code === -32602 && /must provide an? (permitted )?ethereum address/i.test(String(message)))
    );
  };
  return error instanceof BaseError ? error.walk(refused) !== null : refused(error);
};

/** An error that came from the visitor's wallet, not from our own connection, so the network is not blamed for it. */
export function walletProblem(error: unknown): AppError {
  if (isNotAllowed(error)) return new AppError('NOT_ALLOWED');
  const problem = problemOf(error);
  if (problem.code !== 'NETWORK') return problem;
  const cause = (error instanceof BaseError ? error.walk() : error) as { code?: number; message?: string };
  const said = (cause.message ?? String(error)).split('\n')[0].slice(0, 200);
  return new AppError('WALLET', cause.code === undefined ? said : `${said} (${cause.code})`);
}

/** The block of this visitor's own newest transaction, and the next free number of each wallet. */
let ownBlock = 0n;
let ownSince = 0;
/** Also called with the block of something that our server did for this visitor. */
export function sawOwn(block: bigint) {
  if (block <= ownBlock) return;
  ownBlock = block;
  ownSince = Date.now();
}
const nextNonce = new Map<Hex, number>();

export type At = { blockNumber: bigint };
/**
 * Public nodes can be a second behind each other. All reads of one screen use one block that is not older than the
 * visitor's own last transaction. A node that does not have it yet gives an error, and then we ask again.
 */
export async function fresh<T>(work: (at: At) => Promise<T>): Promise<T> {
  const start = Date.now();
  // Just after the visitor's own transaction, its block is new enough. That saves one question.
  for (let isRecent = start - ownSince < 8_000; ; isRecent = false) {
    try {
      const newest = isRecent ? ownBlock : await pub.getBlockNumber({ cacheTime: 0 });
      return await work({ blockNumber: newest > ownBlock ? newest : ownBlock });
    } catch (error) {
      const problem = problemOf(error);
      if (problem.code !== 'NETWORK' || Date.now() - start > patience(8_000, 60_000)) throw problem;
      await new Promise((r) => setTimeout(r, 700));
    }
  }
}

/** `note` stays in this browser. It can hold a company name. */
export type Sending = {
  kind: string;
  nonce: number;
  hash?: Hex;
  raw?: Hex;
  note?: string;
  /** Only for browser wallets, which can replace a transaction: what it did, and how things were before it. */
  call?: { to: Hex; data: Hex; since: string; balance: Hex };
};
export type Done = { kind: string; note?: string; receipt: TransactionReceipt };
const keyOf = (address: Hex) => here('sending', address);
export const sendingOf = (address: Hex) => load<Sending>(keyOf(address));
export const forgetSending = (address: Hex) => save(keyOf(address), undefined);

/** Asks every second for a minute, or three through Nym. One failed answer does not matter. */
async function receiptOf(hash: Hex): Promise<TransactionReceipt> {
  for (const start = Date.now(); Date.now() - start < patience(60_000, 180_000);) {
    const receipt = await pub.getTransactionReceipt({ hash }).catch(() => undefined);
    if (receipt) return receipt;
    await new Promise((r) => setTimeout(r, patience(1_000, 300))); // through Nym the question itself takes long enough
  }
  throw new AppError('SLOW');
}

/** Our server sent something to this visitor: later reads must include it. */
export async function arrived(hash: Hex) {
  const { blockNumber } = await receiptOf(hash);
  sawOwn(blockNumber);
}

const balanceOf = (address: Hex) =>
  fresh((at) =>
    pub.readContract({ address: TOKEN, abi: tokenAbi, functionName: 'confidentialBalanceOf', args: [address], ...at }),
  );
const pauseFor = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Waits for a browser wallet's transaction, also when the visitor speeds it up or cancels it there. */
async function outcomeOf(address: Hex, sending: Sending & { hash: Hex }): Promise<TransactionReceipt> {
  const { hash, call } = sending;
  if (!call) return receiptOf(hash);
  const waiting: Waiting = { address, hash, nonce: sending.nonce, isSure: false, ...call, since: BigInt(call.since) };
  for (const start = Date.now(); Date.now() - start < 60_000;) {
    if (!waiting.isSure) {
      // The wallet chooses the number itself, so the page asks the network for the real one.
      const seen = await pub.getTransaction({ hash }).catch(() => undefined);
      if (seen) {
        Object.assign(waiting, { nonce: seen.nonce, isSure: true });
        save(keyOf(address), { ...sending, nonce: seen.nonce });
      }
    }
    const outcome = await whatHappened(
      {
        receipt: (h) => pub.getTransactionReceipt({ hash: h }).catch(() => undefined),
        count: (a) => pub.getTransactionCount({ address: a }),
        newestBlock: () => pub.getBlockNumber({ cacheTime: 0 }),
        block: async (blockNumber) => (await pub.getBlock({ blockNumber, includeTransactions: true })).transactions,
        pause: () => pauseFor(1_000),
      },
      waiting,
    ).catch(() => ({ what: 'waiting' }) as const); // one failed answer does not matter
    if (outcome.what === 'done') return outcome.receipt;
    if (outcome.what === 'cancelled') {
      forgetSending(address);
      throw new AppError('CANCELLED');
    }
    if (outcome.what === 'unknown') {
      // Only a payment and a sealed name cost something again. Everything else is refused or does nothing the second time.
      const isHarmless = sending.kind !== 'pay' && sending.kind !== 'seal';
      // Every payment changes the sealed balance. Unchanged means that it did not happen, so trying again is safe.
      if (isHarmless || (sending.kind === 'pay' && (await balanceOf(address)) === call.balance)) {
        forgetSending(address);
        throw new AppError('CANCELLED');
      }
      throw new AppError('UNSURE', sending.kind); // the visitor looks in the wallet; nothing is sent until then
    }
    await pauseFor(1_000);
  }
  throw new AppError('SLOW');
}

async function finish(address: Hex, sending: Sending & { hash: Hex }): Promise<Done> {
  const receipt = await outcomeOf(address, sending);
  forgetSending(address);
  sawOwn(receipt.blockNumber);
  nextNonce.set(address, Math.max(nextNonce.get(address) ?? 0, sending.nonce + 1));
  if (receipt.status !== 'success') throw new AppError('FAILED');
  return { kind: sending.kind, note: sending.note, receipt };
}

/** Only one tab may use a wallet at a time. */
async function alone<T>(address: Hex, work: () => Promise<T>): Promise<T> {
  // Old browsers have no locks; there the wallet's own transaction numbers still prevent a double send.
  if (!('locks' in navigator)) return work();
  return navigator.locks.request(keyOf(address), { ifAvailable: true }, (lock) => {
    if (!lock) throw new AppError('BUSY');
    return work();
  });
}

export type Call = { to: Hex; data: Hex; value?: bigint };
/** `sent` runs as soon as the transaction's hash is known. */
export const send = (
  wallet: Wallet,
  kind: string,
  call: Call,
  note?: string,
  sent: (hash: Hex) => void = () => undefined,
): Promise<Done> =>
  alone(wallet.address, async () => {
    if (sendingOf(wallet.address)) throw new AppError('SLOW'); // finish the earlier one first
    const { address, client } = wallet;
    try {
      const isAllowed = await mayUse(wallet).catch((error: unknown) => {
        throw walletProblem(error);
      });
      if (!isAllowed) throw new AppError('NOT_ALLOWED');
      if ((await chainOf(wallet)) !== chain.id) throw new AppError('WRONG_NETWORK');
      // Asking first shows a refusal before the wallet opens, and costs nothing.
      const [gas, counted, gasPrice, balance] = await Promise.all([
        fresh((at) => pub.estimateGas({ account: address, ...call, ...at })),
        pub.getTransactionCount({ address, blockTag: 'pending' }),
        pub.getGasPrice(),
        pub.getBalance({ address }),
      ]);
      const nonce = Math.max(counted, nextNonce.get(address) ?? 0);
      const limit = (gas * 125n) / 100n;
      if (balance < limit * gasPrice + (call.value ?? 0n)) throw new AppError('NO_GAS');
      const sending: Sending = { kind, nonce, note };
      if (client.account.type === 'local') {
        const raw = await client.account.signTransaction({
          type: 'legacy',
          chainId: chain.id,
          nonce,
          gas: limit,
          gasPrice,
          ...call,
        });
        const hash = keccak256(raw);
        if (!save(keyOf(address), { ...sending, hash, raw })) throw new AppError('NO_STORAGE');
        sent(hash); // before the answer, which a closed page would never get
        await deliver(raw);
        return await finish(address, { ...sending, hash });
      }
      const [since, sealedBalance] = await Promise.all([pub.getBlockNumber({ cacheTime: 0 }), balanceOf(address)]);
      sending.call = { to: call.to, data: call.data, since: String(since), balance: sealedBalance };
      if (!save(keyOf(address), sending)) throw new AppError('NO_STORAGE');
      const ask = () =>
        client.request({
          method: 'eth_sendTransaction',
          params: [
            {
              from: address,
              to: call.to,
              data: call.data,
              value: `0x${(call.value ?? 0n).toString(16)}`,
              gas: `0x${limit.toString(16)}`,
              gasPrice: `0x${gasPrice.toString(16)}`, // wallets may suggest ten times what the network asks
            },
          ],
        });
      const hash = await ask()
        .catch(async (error: unknown) => {
          // Refused before sending, because the wallet does not let this page use the account: ask for that, then once more.
          if (!isNotAllowed(error)) throw error;
          if (!(await mayUse(wallet, true))) throw new AppError('NOT_ALLOWED');
          return ask();
        })
        .catch((error: unknown) => {
          throw walletProblem(error);
        });
      save(keyOf(address), { ...sending, hash });
      sent(hash);
      return await finish(address, { ...sending, hash });
    } catch (error) {
      const problem = problemOf(error);
      const now = sendingOf(address);
      // With a hash it may have been sent, even if the answer got lost: keep it. Without one the wallet refused it, but
      // after an unknown wallet error the visitor looks in the wallet first.
      if (now && !now.hash && problem.code !== 'NETWORK' && problem.code !== 'WALLET') forgetSending(address);
      if (now?.hash && problem.code === 'NO_GAS') forgetSending(address);
      throw problem;
    }
  });

/** Sends a signed transaction. Sending the same one again is safe: it can count only once. */
const deliver = (raw: Hex) =>
  pub.sendRawTransaction({ serializedTransaction: raw }).catch((error: unknown) => {
    // The first try arrived and only its answer got lost.
    if (!/already known|already exists|already imported|nonce too low/i.test(String(error))) throw error;
  });

/** Picks up a transaction from before a refresh. Undefined when there is none. */
export const resume = (address: Hex): Promise<Done | undefined> =>
  alone(address, async () => {
    const sending = sendingOf(address);
    if (!sending) return undefined;
    const { hash, raw } = sending;
    if (!hash) throw new AppError('UNSURE', sending.kind);
    // Sending exactly the same one again is safe: it can count only once.
    if (raw) await deliver(raw).catch(() => undefined);
    const done = await finish(address, { ...sending, hash });
    ownSince = 0; // it can be old, and our server may have done more since
    return done;
  });

/** The client number of a wallet, or undefined. */
export async function clientOf(address: Hex, at: At): Promise<bigint | undefined> {
  try {
    return await pub.readContract({ ...cutIn, functionName: 'clientOf', args: [address], ...at });
  } catch (error) {
    if (problemOf(error).detail === 'UnknownClient') return undefined;
    throw problemOf(error);
  }
}

/** Runs many small reads a few at a time, so a public node does not refuse them. */
export async function inGroups<T, R>(items: T[], work: (item: T) => Promise<R>, size = 20): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += size) results.push(...(await Promise.all(items.slice(i, i + size).map(work))));
  return results;
}
export const MAX_LISTED = 200;
/** The newest numbers below `count`, newest first. */
export const newest = (count: bigint) =>
  Array.from({ length: Math.min(Number(count), MAX_LISTED) }, (_, i) => count - 1n - BigInt(i));
