// Gives new visitors a little test BNB and test dollars, so they can try CutIn with an empty wallet.
// The most anybody can ever take is what the helper wallet holds: it has its own key and only test money.
import {
  type Hex,
  type LocalAccount,
  type PublicClient,
  encodeFunctionData,
  isAddress,
  keccak256,
  parseAbi,
  zeroHash,
} from 'viem';

import { type HelpError, type HelpKind, ENOUGH_GAS, TEST_DOLLARS } from '../shared/help.js';
import { type Limiter, memoryLimiter } from './limits.js';

/** Test BNB per wallet: one sealed name with its deposit and more, or one client's whole path. */
export const GAS_GIFT = 2_000_000_000_000_000n; // 0.002
const DOLLARS = BigInt(TEST_DOLLARS) * 1_000_000n; // 6 decimals
const MAX_BODY = 512;
const DAY = 86_400;
/** Extra test dollars after the first gift. Counted in memory, so each copy of the server counts for itself. */
export const MORE_PER_WALLET = 2;
const MORE_PER_DAY = 40;

const tokenAbi = parseAbi([
  'function wrap(address to, uint256 amount) returns (bytes32)',
  'function confidentialBalanceOf(address account) view returns (bytes32)',
]);
const STATUS: Record<HelpError, number> = {
  BAD_REQUEST: 400,
  TOO_MANY_REQUESTS: 429,
  ALREADY: 409,
  EMPTY: 503,
  TRY_AGAIN: 503,
};
class Refused extends Error {
  readonly code: HelpError;
  constructor(code: HelpError) {
    super(code);
    this.code = code;
  }
}

/** Another transaction took this one's number, so this one can never count. */
class Taken extends Error {}
const pauseFor = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type HelperConfig = {
  chainId: number;
  helper: LocalAccount;
  /** The confidential dollar. The helper wallet must have approved it to take its test USDC. */
  token: Hex;
  client: PublicClient;
  maxGasPrice: bigint;
  limiter?: Limiter;
  now?: () => number;
  patience?: { confirm: number; pause: number }; // milliseconds
};

export function createHelper(config: HelperConfig) {
  const { client, helper, token, chainId } = config;
  const limiter = config.limiter ?? memoryLimiter();
  const now = config.now ?? (() => Math.floor(Date.now() / 1000));
  const patience = config.patience ?? { confirm: 30_000, pause: 700 };
  let last: Promise<unknown> = Promise.resolve();

  /** Transactions from one wallet need consecutive numbers, so this copy of the server sends one at a time. */
  const inTurn = <T>(work: () => Promise<T>) => {
    const mine = last.then(work, work);
    last = mine.catch(() => undefined);
    return mine;
  };

  /** Sent, but not confirmed yet. Until it is settled, the same wallet can only wait for it, never get a second one. */
  type Waiting = { hash: Hex; signed: Hex; nonce: number };
  const waiting = new Map<string, Waiting>();
  const receiptOf = (hash: Hex) => client.getTransactionReceipt({ hash }).catch(() => undefined);

  async function settle(key: string, { hash, signed, nonce }: Waiting): Promise<Hex> {
    for (const start = Date.now(); Date.now() - start < patience.confirm;) {
      // Asked before the receipt: if the number is used and ours still has no receipt, another transaction took it.
      const used = await client.getTransactionCount({ address: helper.address }).catch(() => 0);
      const receipt = await receiptOf(hash);
      if (receipt) {
        waiting.delete(key);
        if (receipt.status !== 'success') throw new Refused('TRY_AGAIN');
        return hash;
      }
      if (used > nonce) {
        await pauseFor(patience.pause * 3); // nodes can be slightly behind each other
        if (await receiptOf(hash)) continue;
        waiting.delete(key);
        throw new Taken();
      }
      // The very same transaction again. It can count only once.
      await client.sendRawTransaction({ serializedTransaction: signed }).catch(() => undefined);
      await pauseFor(patience.pause);
    }
    throw new Refused('TRY_AGAIN');
  }

  /** `make` checks that the wallet may have it. It runs in turn, so two requests at once cannot both pass. */
  const send = (key: string, make: () => Promise<{ to: Hex; value?: bigint; data?: Hex }>) =>
    inTurn(async () => {
      const earlier = waiting.get(key);
      if (earlier) {
        try {
          return await settle(key, earlier);
        } catch (error) {
          if (!(error instanceof Taken)) throw error; // otherwise it can never arrive, so a new one is safe
        }
      }
      if ((await client.getChainId()) !== chainId) throw new Error('Wrong chain');
      const tx = await make();
      const gasPrice = await client.getGasPrice();
      if (gasPrice > config.maxGasPrice) throw new Refused('TRY_AGAIN');
      const balance = await client.getBalance({ address: helper.address });
      if (balance < (tx.value ?? 0n) + 21_000n * gasPrice) throw new Refused('EMPTY');
      const gas = tx.data ? ((await client.estimateGas({ account: helper.address, ...tx })) * 125n) / 100n : 21_000n;
      if (balance < (tx.value ?? 0n) + gas * gasPrice) throw new Refused('EMPTY');
      // Another copy of the server can take the same number. Then ours can never count, and we take the next one.
      for (let attempt = 1; ; attempt++) {
        const nonce = await client.getTransactionCount({ address: helper.address, blockTag: 'pending' });
        const signed = await helper.signTransaction({ type: 'legacy', chainId, nonce, gas, gasPrice, ...tx });
        const mine = { hash: keccak256(signed), signed, nonce };
        waiting.set(key, mine);
        try {
          await client.sendRawTransaction({ serializedTransaction: signed });
        } catch (error) {
          // "Already known" means it was sent, and a lost answer may mean it. Then we wait for this one.
          const isRefused = /insufficient funds|underpriced|intrinsic gas|gas limit/i.test(String(error));
          if (isRefused && !(await receiptOf(mine.hash))) {
            waiting.delete(key);
            if (!/replacement/i.test(String(error)) || attempt === 3) throw error;
            continue;
          }
        }
        try {
          return await settle(key, mine);
        } catch (error) {
          if (!(error instanceof Taken) || attempt === 3) throw error;
        }
      }
    });

  const give = (kind: HelpKind, wallet: Hex) =>
    send(`${kind === 'gas' ? 'gas' : 'money'} ${wallet.toLowerCase()}`, async () => {
      if (kind === 'gas') {
        if ((await client.getBalance({ address: wallet })) >= ENOUGH_GAS) throw new Refused('ALREADY');
        return { to: wallet, value: GAS_GIFT };
      }
      // The blockchain remembers who already got money, so the first gift is given once by every copy of the server.
      const balance = await client.readContract({
        address: token,
        abi: tokenAbi,
        functionName: 'confidentialBalanceOf',
        args: [wallet],
      });
      if ((kind === 'money') !== (balance === zeroHash))
        throw new Refused(kind === 'money' ? 'ALREADY' : 'BAD_REQUEST');
      // How much a wallet has left is sealed, so we cannot check it. A daily limit is what stops abuse.
      if (kind === 'more') {
        limit(`more ${wallet.toLowerCase()}`, MORE_PER_WALLET, DAY);
        limit('more', MORE_PER_DAY, DAY);
      }
      return { to: token, data: encodeFunctionData({ abi: tokenAbi, functionName: 'wrap', args: [wallet, DOLLARS] }) };
    });

  const limit = (key: string, max: number, seconds = 3_600) => {
    if (!limiter(key, max, seconds, now())) throw new Refused('TOO_MANY_REQUESTS');
  };

  return async (request: Request): Promise<Response> => {
    const json = (body: unknown, status = 200) =>
      Response.json(body, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
    try {
      if (request.method !== 'POST') throw new Refused('BAD_REQUEST');
      // Vercel sets this header itself and overwrites whatever a visitor sends.
      const ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'unknown';
      limit(`help ip ${ip}`, 12);
      const text = await request.text();
      if (text.length > MAX_BODY) throw new Refused('BAD_REQUEST');
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        throw new Refused('BAD_REQUEST');
      }
      const { wallet, kind } = (body ?? {}) as Record<string, unknown>;
      if (typeof wallet !== 'string' || !isAddress(wallet) || (kind !== 'gas' && kind !== 'money' && kind !== 'more'))
        throw new Refused('BAD_REQUEST');
      limit(`help ${kind} ${wallet.toLowerCase()}`, 3);
      return json({ hash: await give(kind, wallet) });
    } catch (error) {
      if (error instanceof Refused) return json({ error: error.code }, STATUS[error.code]);
      console.error(`helper: ${error instanceof Error ? error.name : 'unknown error'}`);
      return json({ error: 'TRY_AGAIN' }, STATUS.TRY_AGAIN);
    }
  };
}
