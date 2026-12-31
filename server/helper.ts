// Gives new visitors a little test BNB and test dollars, so they can try CutIn with an empty wallet.
// The most anybody can ever take is what the helper wallet holds: it has its own key and only test money.
import {
  type Hex,
  type LocalAccount,
  type PublicClient,
  encodeFunctionData,
  isAddress,
  parseAbi,
  zeroHash,
} from 'viem';

import { type HelpError, type HelpKind, ENOUGH_GAS, TEST_DOLLARS } from '../shared/help.js';
import { type Limiter, memoryLimiter } from './limits.js';

/** Test BNB per wallet: one sealed name with its deposit and more, or one client's whole path. */
export const GAS_GIFT = 2_000_000_000_000_000n; // 0.002
const DOLLARS = BigInt(TEST_DOLLARS) * 1_000_000n; // 6 decimals
const MAX_BODY = 512;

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

export type HelperConfig = {
  chainId: number;
  helper: LocalAccount;
  /** The confidential dollar. The helper wallet must have approved it to take its test USDC. */
  token: Hex;
  client: PublicClient;
  maxGasPrice: bigint;
  limiter?: Limiter;
  now?: () => number;
};

export function createHelper(config: HelperConfig) {
  const { client, helper, token, chainId } = config;
  const limiter = config.limiter ?? memoryLimiter();
  const now = config.now ?? (() => Math.floor(Date.now() / 1000));
  let last: Promise<unknown> = Promise.resolve();

  /** Transactions from one wallet need consecutive numbers, so this copy of the server sends one at a time. */
  const inTurn = <T>(work: () => Promise<T>) => {
    const mine = last.then(work, work);
    last = mine.catch(() => undefined);
    return mine;
  };

  const send = (tx: { to: Hex; value?: bigint; data?: Hex }) =>
    inTurn(async () => {
      if ((await client.getChainId()) !== chainId) throw new Error('Wrong chain');
      const gasPrice = await client.getGasPrice();
      if (gasPrice > config.maxGasPrice) throw new Refused('TRY_AGAIN');
      const balance = await client.getBalance({ address: helper.address });
      if (balance < (tx.value ?? 0n) + 21_000n * gasPrice) throw new Refused('EMPTY');
      const gas = tx.data ? ((await client.estimateGas({ account: helper.address, ...tx })) * 125n) / 100n : 21_000n;
      if (balance < (tx.value ?? 0n) + gas * gasPrice) throw new Refused('EMPTY');
      // Another copy of the server can take the same number. Then the network refuses ours, and we take the next one.
      for (let attempt = 1; ; attempt++) {
        const nonce = await client.getTransactionCount({ address: helper.address, blockTag: 'pending' });
        const signed = await helper.signTransaction({ type: 'legacy', chainId, nonce, gas, gasPrice, ...tx });
        try {
          const hash = await client.sendRawTransaction({ serializedTransaction: signed });
          const { status } = await client.waitForTransactionReceipt({ hash, timeout: 30_000 });
          if (status !== 'success') throw new Refused('TRY_AGAIN');
          return hash;
        } catch (error) {
          const isTaken = /nonce|already known|underpriced/i.test(String(error));
          if (!isTaken || attempt === 3) throw error;
        }
      }
    });

  const give = async (kind: HelpKind, wallet: Hex) => {
    if (kind === 'gas') {
      if ((await client.getBalance({ address: wallet })) >= ENOUGH_GAS) throw new Refused('ALREADY');
      return send({ to: wallet, value: GAS_GIFT });
    }
    // The blockchain remembers who already got money, so this limit holds for every copy of the server.
    const balance = await client.readContract({
      address: token,
      abi: tokenAbi,
      functionName: 'confidentialBalanceOf',
      args: [wallet],
    });
    if (balance !== zeroHash) throw new Refused('ALREADY');
    const data = encodeFunctionData({ abi: tokenAbi, functionName: 'wrap', args: [wallet, DOLLARS] });
    return send({ to: token, data });
  };

  const limit = (key: string, max: number) => {
    if (!limiter(key, max, 3_600, now())) throw new Refused('TOO_MANY_REQUESTS');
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
      if (typeof wallet !== 'string' || !isAddress(wallet) || (kind !== 'gas' && kind !== 'money'))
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
