// Finishes what follows a sign-up or a payment: comparing the sealed names, then paying out the whole list. Visitors need
// no test BNB for it, and it also happens when they close the page. Anyone can call both steps in the contract, and the
// contract decides whose turn it is. So this server cannot choose who is paid, and its calls give no hint about who won.
import { type Hex, type LocalAccount, type PublicClient, encodeFunctionData, isHex, parseAbi, size } from 'viem';

import { type Limiter, memoryLimiter } from './limits.js';
import { NotSent, type SenderConfig, createSender } from './sender.js';

const abi = parseAbi([
  'function check(uint256 client, uint256 max)',
  'function payOut(uint256 client)',
  'function clientCount() view returns (uint256)',
  'function clientInfo(uint256) view returns (address wallet, uint64 joinedAt, uint256 start, uint256 upTo, uint256 checked)',
  'function payoutOf(uint256) view returns (uint256 next, uint256 left)',
  'error UnknownClient()',
]);
const CHECKS = 25n;
const DAY = 86_400;
/** The newest clients that the backup looks at. */
const LOOK_BACK = 200n;

export type PayoutConfig = {
  chainId: number;
  contract: Hex;
  /** A wallet only for this. What it holds is the most that can ever be spent. */
  payer: LocalAccount;
  client: PublicClient;
  maxGasPrice: bigint;
  /** Transactions per day, for all clients together and for one. */
  perDay?: number;
  perClient?: number;
  /** Stop starting new steps after this many milliseconds. */
  time?: number;
  limiter?: Limiter;
  now?: () => number;
  patience?: SenderConfig['patience'];
};

export function createPayouts(config: PayoutConfig) {
  const { client, contract, perDay = 150, perClient = 24, time = 40_000 } = config;
  const limiter = config.limiter ?? memoryLimiter();
  const now = config.now ?? (() => Math.floor(Date.now() / 1000));
  const send = createSender({ ...config, account: config.payer });
  const read = { address: contract, abi } as const;

  /**
   * The next step for this client, or undefined when nothing is left to do. Public nodes can be a moment behind. `known`
   * is the last block that we know about: a node that does not have it yet refuses, instead of telling us old news.
   */
  async function nextStep(id: bigint, known = 0n): Promise<Hex | undefined> {
    const newest = await client.getBlockNumber({ cacheTime: 0 });
    const at = { ...read, blockNumber: newest > known ? newest : known };
    const [[, , , upTo, checked], [, left]] = await Promise.all([
      client.readContract({ ...at, functionName: 'clientInfo', args: [id] }),
      client.readContract({ ...at, functionName: 'payoutOf', args: [id] }),
    ]);
    if (checked < upTo) return encodeFunctionData({ abi, functionName: 'check', args: [id, CHECKS] });
    return left > 0n ? encodeFunctionData({ abi, functionName: 'payOut', args: [id] }) : undefined;
  }

  /** True when everything is done for this client. */
  async function finish(id: bigint, until: number, since?: bigint): Promise<boolean> {
    let known = since;
    for (let failed = 0; ;) {
      let sent: Hex | undefined;
      try {
        sent = await send(`client ${String(id)}`, async () => {
          const data = await nextStep(id, known);
          if (!data) return undefined;
          if (!limiter(`payout ${String(id)}`, perClient, DAY, now()) || !limiter('payout', perDay, DAY, now()))
            throw new NotSent('EMPTY');
          return { to: contract, data };
        });
      } catch (error) {
        // A node that is behind, or somebody else did this step first. Nothing was sent: look again.
        if (error instanceof NotSent || String(error).includes('UnknownClient') || ++failed > 3) throw error;
        await new Promise((r) => setTimeout(r, 1_000));
        continue;
      }
      if (!sent) return true;
      if (Date.now() > until) return false;
      failed = 0;
      known = (await client.getTransactionReceipt({ hash: sent }).catch(() => undefined))?.blockNumber ?? known;
    }
  }

  /** The backup: finishes what was left behind, the longest waiting first. One that fails does not stop the others. */
  async function finishOthers(until: number) {
    const count = await client.readContract({ ...read, functionName: 'clientCount' });
    const first = count > LOOK_BACK ? count - LOOK_BACK : 0n;
    for (let at = first; at < count && Date.now() < until; at += 20n) {
      const ids = Array.from({ length: Number(count - at < 20n ? count - at : 20n) }, (_, i) => at + BigInt(i));
      const open = await Promise.all(ids.map(async (id) => ((await nextStep(id)) ? [id] : [])));
      for (const id of open.flat()) {
        if (Date.now() > until) return;
        await finish(id, until).catch((error: unknown) => {
          console.error(`payouts: ${error instanceof Error ? error.name : 'unknown error'}`);
        });
      }
    }
  }

  /** The page reads from this block on, because its own node may still be a little behind ours. */
  const answer = async (done: boolean) => ({ done, block: String(await client.getBlockNumber({ cacheTime: 0 })) });

  return async (request: Request): Promise<Response> => {
    const json = (body: unknown, status = 200) =>
      Response.json(body, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
    try {
      const until = Date.now() + time;
      // Vercel sets this header itself and overwrites whatever a visitor sends.
      const ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'unknown';
      if (!limiter(`payouts ip ${ip}`, 60, 3_600, now())) return json({ error: 'TOO_MANY_REQUESTS' }, 429);
      if (request.method === 'GET') {
        await finishOthers(until); // the host's daily timer
        return json({ done: true });
      }
      const text = request.method === 'POST' ? await request.text() : '';
      let body: unknown;
      try {
        body = text.length > 300 ? null : JSON.parse(text);
      } catch {
        body = null;
      }
      const { client: wanted, after } = (body ?? {}) as Record<string, unknown>;
      const isAll = wanted === undefined;
      if (!body || (!isAll && !(typeof wanted === 'string' && /^\d{1,9}$/.test(wanted))))
        return json({ error: 'BAD_REQUEST' }, 400);
      if (after !== undefined && !(isHex(after) && size(after) === 32)) return json({ error: 'BAD_REQUEST' }, 400);
      // The page asks as soon as its own transaction is sent, so that closing the page afterwards does not matter.
      const first =
        after === undefined
          ? undefined
          : await client
              .waitForTransactionReceipt({ hash: after, timeout: 20_000, pollingInterval: 500 })
              .catch(() => undefined);
      if (isAll) {
        await finishOthers(until);
        return json(await answer(true));
      }
      return json(await answer(await finish(BigInt(wanted), until, first?.blockNumber)));
    } catch (error) {
      if (error instanceof NotSent) {
        console.error(`payouts: ${error.code}`);
        return json({ error: error.code }, 503);
      }
      if (String(error).includes('UnknownClient')) return json({ error: 'BAD_REQUEST' }, 400);
      console.error(`payouts: ${error instanceof Error ? error.name : 'unknown error'}`);
      return json({ error: 'TRY_AGAIN' }, 503);
    }
  };
}
