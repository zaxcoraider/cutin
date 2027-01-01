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
import { NotSent, createSender } from './sender.js';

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
  const { client, token } = config;
  const limiter = config.limiter ?? memoryLimiter();
  const now = config.now ?? (() => Math.floor(Date.now() / 1000));
  const send = createSender({ ...config, account: config.helper });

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
      if (error instanceof Refused || error instanceof NotSent) return json({ error: error.code }, STATUS[error.code]);
      console.error(`helper: ${error instanceof Error ? error.name : 'unknown error'}`);
      return json({ error: 'TRY_AGAIN' }, STATUS.TRY_AGAIN);
    }
  };
}
