// The live demo without a wallet. The server plays Ana, Ben, the client and the firm on the demo copy of CutIn.
//
// It remembers nothing. The browser carries a signed note (`run`) from step to step. Every transaction is fully decided
// by that note, including its number in the wallet, so asking for a step again gives the very same transaction, and the
// blockchain accepts it only once. Nobody can pay twice by retrying.
import { randomBytes } from 'node:crypto';
import {
  type Abi,
  type Hex,
  type LocalAccount,
  type PublicClient,
  type TransactionReceipt,
  encodeFunctionData,
  isAddressEqual,
  keccak256,
  parseAbi,
  parseEventLogs,
} from 'viem';

import {
  COMPANIES,
  type DemoError,
  type DemoTx,
  type OpenAnswer,
  NEEDS,
  PAYMENT,
  type PrepareAnswer,
  type Reader,
  type StartAnswer,
  type StepAnswer,
} from '../shared/demo.js';
import { companyId } from '../shared/identity.js';
import { CLIENT_START_NONCE, type KitWallets, countKits, isFree } from './demo-kits.js';
import { signJoin } from './identity.js';
import { type Limiter, memoryLimiter } from './limits.js';
import { signedNotes } from './signed.js';
import { makeCompanyTag } from './token.js';

const abi = parseAbi([
  'function introduce(bytes32 encId, bytes proof) payable',
  'function join(bytes32 encId, bytes proof, bytes32 companyTag, uint256 expiry, bytes signature)',
  'function advanceFirstLive(uint256 max)',
  'function check(uint256 client, uint256 max)',
  'function pay(bytes32 encAmount, bytes proof)',
  'function claimBatch(uint256 client, uint256 from, uint256 max)',
  'function claimCashback(uint256 client)',
  'function firstLive() view returns (uint256)',
  'function introductionCount() view returns (uint256)',
  'function introductionInfo(uint256) view returns (address owner, uint64 expiresAt, bool depositRefunded)',
  'function depositAmount() view returns (uint256)',
  'function clientOf(address) view returns (uint256)',
  'function clientInfo(uint256) view returns (address wallet, uint64 joinedAt, uint256 start, uint256 upTo, uint256 checked)',
  'error UnknownClient()',
  'event Introduced(uint256 indexed introduction, address indexed owner, uint64 expiresAt)',
  'event Joined(uint256 indexed client, address indexed wallet, uint256 start, uint256 upTo)',
  'event Checked(uint256 indexed client, uint256 checked, uint256 upTo)',
  'event Claimed(uint256 indexed client, uint256 indexed introduction, address indexed owner, bytes32 amount)',
  'event CashbackClaimed(uint256 indexed client, address indexed wallet, bytes32 amount)',
  // From Zama's contracts: used to find what one payment added to the firm's total.
  'event FheAdd(address indexed caller, bytes32 lhs, bytes32 rhs, bytes1 scalarByte, bytes32 result)',
  'function persistAllowed(bytes32,address) view returns (bool)',
  'event Allowed(address indexed caller, address indexed account, bytes32 handle)',
]);

const anyAbi: Abi = abi;

const RUN_LIFETIME = 30 * 60; // seconds
const CHECK_SIZE = 25;
const CLAIM_SIZE = 8;
const MAX_LIVE = 60; // every client is compared with all of them: more would be slow, and cost more than a kit holds
const MAX_GAS_PRICE = 120_000_000n; // 0.12 gwei. Usually 0.1. Kits are funded for this price: see scripts/demo-kits.ts
const DAY = 86_400;
const RUNS_PER_VISITOR = 12;
/** Fixed limits, because a retry must produce the same transaction. Measured on testnet, plus at least 20%. */
const GAS = {
  introduce: 450_000n,
  advance: 1_500_000n,
  join: 800_000n,
  check: (n: number) => 200_000n + 160_000n * BigInt(n),
  pay: 1_250_000n,
  claim: (n: number) => 300_000n + 480_000n * BigInt(n),
  cashback: 650_000n,
};

export type Sealed = { handle: Hex; proof: Hex };
export type DemoConfig = {
  chainId: number;
  contract: Hex;
  seed: Buffer;
  wallets: KitWallets;
  signer: LocalAccount;
  firm: LocalAccount;
  client: PublicClient;
  /** Hands a signed transaction to the network. May fail or be repeated: the receipt decides. */
  broadcast: (raw: Hex) => Promise<unknown>;
  seal: (value: bigint, type: 'euint64' | 'euint128', user: Hex) => Promise<Sealed>;
  /** Opens values as this reader. Fails while the network is still computing them. */
  open: (handles: Hex[], reader: LocalAccount) => Promise<bigint[]>;
  runsPerDay: number;
  /** Started runs per internet address and day. */
  runsPerVisitor?: number;
  maxGasPrice?: bigint;
  /** The simulator computes on-chain what Zama computes off-chain, so it needs more gas than testnet. */
  gasTimes?: bigint;
  limiter?: Limiter;
  now?: () => number;
  patience?: { confirm: number; open: number; pause: number }; // milliseconds
};

type Run = {
  kit: number;
  company: number;
  other: number;
  suffix: string;
  gasPrice: string;
  expires: number;
  introductions?: [number, number];
  client?: number;
  compared?: number;
  nonce?: number;
  paid?: { before: Hex | null; after: Hex };
  results?: { ana: Hex; ben: Hex; client: Hex };
};
type Prepared = { id: string; part: string; sealed: Sealed; signature?: Hex; tag?: Hex; advance?: boolean };

class Refused extends Error {
  readonly code: DemoError;
  constructor(code: DemoError) {
    super(code);
    this.code = code;
  }
}
const STATUS: Record<DemoError, number> = {
  BAD_REQUEST: 400,
  EXPIRED: 410,
  TAKEN: 409,
  BUSY: 503,
  TOO_MANY_REQUESTS: 429,
  SLOW: 504,
  FAILED: 502,
  NETWORK: 503,
};
const pauseFor = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function createDemoServer(config: DemoConfig) {
  const { chainId, contract, client, wallets, signer, firm, seed } = config;
  const limiter = config.limiter ?? memoryLimiter();
  const now = config.now ?? (() => Math.floor(Date.now() / 1000));
  const patience = config.patience ?? { confirm: 45_000, open: 60_000, pause: 400 };
  const maxGasPrice = config.maxGasPrice ?? MAX_GAS_PRICE;
  const notes = signedNotes(seed);
  const read = { address: contract, abi } as const;

  const domainOf = (run: Run, which: 'company' | 'other') => `${COMPANIES[run[which]].slug}-${run.suffix}.example`;
  const idOf = (run: Run) => `${String(run.kit)}-${run.suffix}`;
  function readRun(note: unknown): Run {
    const run = notes.read('run', note) as Run | null;
    if (!run) throw new Refused('BAD_REQUEST');
    if (run.expires < now()) throw new Refused('EXPIRED');
    return run;
  }

  // ---------------------------------------------------------------- transactions

  type Call = { functionName: string; args: readonly unknown[]; gas: bigint; value?: bigint };
  type Sent = { hash: Hex; receipt: Promise<TransactionReceipt> };
  /** Signs and sends one transaction. The same input always gives the same transaction. */
  async function send(run: Run, account: LocalAccount, nonce: number, call: Call): Promise<Sent> {
    const raw = await account.signTransaction({
      type: 'legacy',
      chainId,
      to: contract,
      nonce,
      gas: call.gas * (config.gasTimes ?? 1n),
      gasPrice: BigInt(run.gasPrice),
      value: call.value ?? 0n,
      data: encodeFunctionData({ abi: anyAbi, functionName: call.functionName, args: call.args }),
    });
    const hash = keccak256(raw);
    const find = () => client.getTransactionReceipt({ hash }).catch(() => null);
    const wait = async () => {
      const start = Date.now();
      let lastSent = 0;
      let missing = 0;
      while (Date.now() - start < patience.confirm) {
        const receipt = await find();
        if (receipt) {
          if (receipt.status !== 'success') throw new Refused('FAILED');
          return receipt;
        }
        // The number is used, but not by this transaction. Asked a few times, because a node can be slightly behind.
        const used = await client.getTransactionCount({ address: account.address }).catch(() => 0);
        if (used > nonce && ++missing >= 10) throw new Refused('TAKEN');
        if (Date.now() - lastSent > 5_000) {
          lastSent = Date.now();
          await config.broadcast(raw).catch(() => undefined); // may already be known; the receipt decides
        }
        await pauseFor(patience.pause);
      }
      throw new Refused('SLOW');
    };
    const receipt = wait();
    receipt.catch(() => undefined); // always awaited later; this only avoids a warning until then
    return { hash, receipt };
  }
  const eventsOf = (receipt: TransactionReceipt) =>
    parseEventLogs({ abi, logs: receipt.logs.filter((l) => isAddressEqual(l.address, contract)) });
  function eventOf<N extends ReturnType<typeof eventsOf>[number]['eventName']>(receipt: TransactionReceipt, name: N) {
    const found = eventsOf(receipt).find((e) => e.eventName === name);
    if (!found) throw new Refused('FAILED');
    return found as Extract<ReturnType<typeof eventsOf>[number], { eventName: N }>;
  }

  // ---------------------------------------------------------------- what the browser can ask

  let deposit: bigint | undefined;
  /** Fixed when the contract is made, so a retry still gives the same transaction. */
  const depositOf = async () => (deposit ??= await client.readContract({ ...read, functionName: 'depositAmount' }));

  let kits = { count: 0, at: -Infinity };
  const handedOut = new Map<number, number>(); // kit -> until when this copy of the server avoids giving it again
  let counting: Promise<void> | undefined;
  /** Counts the kits at most once a minute, and only once when two parts of a request need it. */
  const refreshKits = () =>
    (counting ??= (async () => {
      if (now() - kits.at > 60) kits = { count: await countKits(client, wallets, contract), at: now() };
    })().finally(() => {
      counting = undefined;
    }));
  /** A free kit, picked at random. If two visitors still get the same one, the blockchain accepts only the first, and
   *  the other is told to start again. */
  async function pickKit() {
    await refreshKits();
    const shuffled = Array.from({ length: kits.count }, (_, kit) => ({ kit, r: randomBytes(4).readUInt32BE() }));
    const reserved = (kit: number) => Number((handedOut.get(kit) ?? 0) > now());
    const order = shuffled.sort((a, b) => reserved(a.kit) - reserved(b.kit) || a.r - b.r).map((x) => x.kit);
    const free: number[] = [];
    for (let i = 0; i < order.length && !free.some((kit) => !reserved(kit)); i += 20) {
      const some = order.slice(i, i + 20);
      const answers = await Promise.all(some.map((kit) => isFree(client, wallets, kit)));
      free.push(...some.filter((_, n) => answers[n]));
    }
    // Checked again here, because another visitor may have been given one during the wait. Nothing waits after this.
    const kit = free.find((k) => !reserved(k)) ?? free.at(0);
    if (kit !== undefined) {
      handedOut.set(kit, now() + 600);
      return kit;
    }
    throw new Refused('BUSY');
  }
  const expiryOf = async (i: bigint) =>
    Number((await client.readContract({ ...read, functionName: 'introductionInfo', args: [i] }))[1]);
  /** Introductions are in order of time, so the first one with a later expiry can be found by halving. */
  async function countSince(expiry: number, total: bigint) {
    let [low, high] = [0n, total];
    while (low < high) {
      const middle = (low + high) / 2n;
      if ((await expiryOf(middle)) < expiry) low = middle + 1n;
      else high = middle;
    }
    return Number(total - low);
  }
  const joinedAt = new Map<number, number>(); // kit -> when its client joined. That never changes, so it is asked once
  /** When this kit's client joined, or 0. */
  async function joinTime(kit: number) {
    const known = joinedAt.get(kit);
    if (known !== undefined) return known;
    const { address } = wallets(kit, 'client');
    let id: bigint;
    try {
      id = await client.readContract({ ...read, functionName: 'clientOf', args: [address] });
    } catch (error) {
      if (String(error).includes('UnknownClient')) return 0;
      throw error;
    }
    const time = Number((await client.readContract({ ...read, functionName: 'clientInfo', args: [id] }))[1]);
    joinedAt.set(kit, time);
    return time;
  }
  /** `today` counts only our own wallets, so names that outsiders seal cannot use up the daily runs. */
  async function usage() {
    const total = await client.readContract({ ...read, functionName: 'introductionCount' });
    const live = await countSince(now(), total);
    await refreshKits();
    let today = 0;
    for (let i = 0; i < kits.count; i += 20) {
      const some = Array.from({ length: Math.min(20, kits.count - i) }, (_, n) => i + n);
      today += (await Promise.all(some.map(joinTime))).filter((time) => time > now() - DAY).length;
    }
    return { today, live };
  }

  async function start(body: Record<string, unknown>): Promise<StartAnswer> {
    const company = COMPANIES.findIndex((c) => c.slug === body.company);
    if (company < 0) throw new Refused('BAD_REQUEST');
    const [kit, { today, live }, price, seen] = await Promise.all([
      pickKit(),
      usage(),
      client.getGasPrice(),
      client.getChainId(),
    ]);
    if (seen !== chainId) throw new Error('Wrong chain');
    if (today >= config.runsPerDay || live > MAX_LIVE || price > maxGasPrice) throw new Refused('BUSY');
    const run: Run = {
      kit,
      company,
      other: (company + 1) % COMPANIES.length,
      suffix: randomBytes(4).toString('hex'),
      gasPrice: String(price),
      expires: now() + RUN_LIFETIME,
    };
    return { run: notes.write('run', run), company: COMPANIES[company].name, other: COMPANIES[run.other].name };
  }

  /** Encryption for a later step. The browser asks while the visitor is still reading. */
  async function prepare(body: Record<string, unknown>): Promise<PrepareAnswer> {
    const run = readRun(body.run);
    const wallet = (role: 'ana' | 'ben' | 'client') => wallets(run.kit, role).address;
    const base = { id: idOf(run), part: String(body.part) };
    let prepared: Prepared;
    if (body.part === 'ana' || body.part === 'ben') {
      const id = companyId(domainOf(run, body.part === 'ana' ? 'company' : 'other'));
      prepared = { ...base, sealed: await config.seal(id, 'euint128', wallet(body.part)) };
    } else if (body.part === 'join') {
      const domain = domainOf(run, 'company');
      const first = await client.readContract({ ...read, functionName: 'firstLive' });
      const [sealed, count] = await Promise.all([
        config.seal(companyId(domain), 'euint128', wallet('client')),
        client.readContract({ ...read, functionName: 'introductionCount' }),
      ]);
      const advance = first < count && (await expiryOf(first)) < now();
      const tag = makeCompanyTag(seed, domain);
      const signature = await signJoin(signer, chainId, contract, {
        client: wallet('client'),
        encryptedId: sealed.handle,
        companyTag: tag,
        expiry: BigInt(run.expires + 600),
      });
      prepared = { ...base, sealed, signature, tag, advance };
    } else if (body.part === 'pay') {
      prepared = { ...base, sealed: await config.seal(BigInt(PAYMENT) * 1_000_000n, 'euint64', wallet('client')) };
    } else throw new Refused('BAD_REQUEST');
    return { prepared: notes.write('prepared', prepared) };
  }

  const STEPS = {
    async seal(run: Run, ana: Prepared, ben: Prepared): Promise<DemoTx[]> {
      const value = await depositOf();
      const seal = (role: 'ana' | 'ben', v: Sealed) =>
        send(run, wallets(run.kit, role), 0, {
          functionName: 'introduce',
          args: [v.handle, v.proof],
          gas: GAS.introduce,
          value,
        });
      if (run.introductions) throw new Refused('BAD_REQUEST');
      const sent = await Promise.all([seal('ana', ana.sealed), seal('ben', ben.sealed)]);
      const [a, b] = await Promise.all(sent.map((s) => s.receipt));
      run.introductions = [
        Number(eventOf(a, 'Introduced').args.introduction),
        Number(eventOf(b, 'Introduced').args.introduction),
      ];
      return [
        { label: "Ana's seal", hash: sent[0].hash },
        { label: "Ben's seal", hash: sent[1].hash },
      ];
    },

    async join(run: Run, { sealed, signature, tag, advance }: Prepared): Promise<DemoTx[]> {
      if (!run.introductions || run.client !== undefined) throw new Refused('BAD_REQUEST');
      const me = wallets(run.kit, 'client');
      let nonce = CLIENT_START_NONCE;
      // Sent together; the wallet's numbering keeps them in order.
      const skip = advance
        ? await send(run, me, nonce++, { functionName: 'advanceFirstLive', args: [200n], gas: GAS.advance })
        : undefined;
      const joining = await send(run, me, nonce++, {
        functionName: 'join',
        args: [sealed.handle, sealed.proof, tag, BigInt(run.expires + 600), signature],
        gas: GAS.join,
      });
      await skip?.receipt;
      const joined = eventOf(await joining.receipt, 'Joined').args;
      const txs = [{ label: 'Joining', hash: joining.hash }];
      const checks: Sent[] = [];
      for (let left = Number(joined.upTo - joined.start); left > 0; left -= CHECK_SIZE)
        checks.push(
          await send(run, me, nonce++, {
            functionName: 'check',
            args: [joined.client, BigInt(CHECK_SIZE)],
            gas: GAS.check(Math.min(left, CHECK_SIZE)),
          }),
        );
      const done = await Promise.all(checks.map((c) => c.receipt));
      const last = eventOf(done[done.length - 1], 'Checked').args;
      if (last.checked !== last.upTo) throw new Refused('FAILED');
      txs.push(...checks.map((c, i) => ({ label: i ? `Comparing ${String(i + 1)}` : 'Comparing', hash: c.hash })));
      run.compared = Number(joined.upTo - joined.start);
      run.client = Number(joined.client);
      run.nonce = nonce;
      return txs;
    },

    async pay(run: Run, { sealed }: Prepared): Promise<DemoTx[]> {
      if (run.client === undefined || run.nonce === undefined || run.paid) throw new Refused('BAD_REQUEST');
      const sent = await send(run, wallets(run.kit, 'client'), run.nonce, {
        functionName: 'pay',
        args: [sealed.handle, sealed.proof],
        gas: GAS.pay,
      });
      const receipt = await sent.receipt;
      run.paid = await firmTotals(receipt);
      run.nonce++;
      return [{ label: 'The payment', hash: sent.hash }];
    },

    async claim(run: Run): Promise<DemoTx[]> {
      const { client: id, introductions, nonce } = run;
      if (id === undefined || !introductions || nonce === undefined || !run.paid || run.results)
        throw new Refused('BAD_REQUEST');
      const [first, last] = [Math.min(...introductions), Math.max(...introductions)];
      // Other visitors may have sealed names in between. A batch pays a whole range, at most eight.
      const ranges = last - first < CLAIM_SIZE ? [[first, last - first + 1]] : [first, last].map((i) => [i, 1]);
      const me = wallets(run.kit, 'client');
      const claims = await Promise.all(
        ranges.map(([from, max], i) =>
          send(run, me, nonce + i, {
            functionName: 'claimBatch',
            args: [BigInt(id), BigInt(from), BigInt(max)],
            gas: GAS.claim(max),
          }),
        ),
      );
      const cashback = await send(run, me, nonce + ranges.length, {
        functionName: 'claimCashback',
        args: [BigInt(id)],
        gas: GAS.cashback,
      });
      const claimed = (await Promise.all(claims.map((c) => c.receipt)))
        .flatMap(eventsOf)
        .filter((e) => e.eventName === 'Claimed');
      const amountFor = (introduction: number) => {
        const found = claimed.find((e) => Number(e.args.introduction) === introduction);
        if (!found) throw new Refused('FAILED');
        return found.args.amount;
      };
      run.results = {
        ana: amountFor(introductions[0]),
        ben: amountFor(introductions[1]),
        client: eventOf(await cashback.receipt, 'CashbackClaimed').args.amount,
      };
      const labels =
        claims.length === 1 ? ['Ana and Ben'] : introductions[0] === first ? ['Ana', 'Ben'] : ['Ben', 'Ana'];
      return [
        ...claims.map((c, i) => ({ label: labels[i], hash: c.hash })),
        { label: 'Cashback', hash: cashback.hash },
      ];
    },
  };

  /** The firm's encrypted total before and after this one payment. Read from the payment itself, because other
   *  visitors pay the same firm at the same time. */
  async function firmTotals(receipt: TransactionReceipt) {
    const logs = parseEventLogs({ abi, eventName: ['FheAdd', 'Allowed'], logs: receipt.logs });
    const ours = logs.filter((l) => isAddressEqual(l.args.caller, contract));
    const allowed = ours.find((l) => l.eventName === 'Allowed' && isAddressEqual(l.args.account, firm.address));
    const after = allowed?.eventName === 'Allowed' ? allowed.args.handle : undefined;
    const sum = ours.find((l) => l.eventName === 'FheAdd' && l.args.result === after);
    if (!after || !allowed || sum?.eventName !== 'FheAdd') throw new Refused('FAILED');
    // The firm may open every total except the empty one before its very first payment, which counts as zero.
    const before = sum.args.lhs;
    const access = { address: allowed.address, abi, functionName: 'persistAllowed' } as const; // Zama's access list
    const isTotal = await client.readContract({ ...access, args: [before, firm.address] });
    return { before: isTotal ? before : null, after };
  }

  async function step(body: Record<string, unknown>, ip: string): Promise<StepAnswer> {
    const run = readRun(body.run);
    const name = body.step;
    if (name !== 'seal' && name !== 'join' && name !== 'pay' && name !== 'claim') throw new Refused('BAD_REQUEST');
    const given: unknown[] = Array.isArray(body.prepared) ? body.prepared : [];
    const [first, second] = NEEDS[name].map((part, i) => {
      const prepared = notes.read('prepared', given[i]) as Prepared | null;
      if (prepared?.id !== idOf(run) || prepared.part !== part) throw new Refused('BAD_REQUEST');
      return prepared;
    });
    // A run costs us something from its first transaction on. Asking for the same one again does not count twice.
    if (name === 'seal' && limiter(`run ${idOf(run)}`, 1, RUN_LIFETIME * 2, now()))
      if (!limiter(`day ${ip}`, config.runsPerVisitor ?? RUNS_PER_VISITOR, DAY, now()))
        throw new Refused('TOO_MANY_REQUESTS');
    const txs = await STEPS[name](run, first, second);
    return { run: notes.write('run', run), txs, compared: run.compared };
  }

  async function open(body: Record<string, unknown>): Promise<OpenAnswer> {
    const run = readRun(body.run);
    const reader = body.reader as Reader;
    if (!run.results || !run.paid || !['ana', 'ben', 'client', 'firm'].includes(reader))
      throw new Refused('BAD_REQUEST');
    const [handles, account] =
      reader === 'firm'
        ? ([[run.paid.after, ...(run.paid.before ? [run.paid.before] : [])], firm] as const)
        : ([[run.results[reader]], wallets(run.kit, reader)] as const);
    const start = Date.now();
    for (;;) {
      try {
        const values = await config.open([...handles], account);
        const value = values[0] - (values.at(1) ?? 0n);
        return { dollars: Number(value) / 1_000_000 };
      } catch {
        if (Date.now() - start > patience.open) throw new Refused('SLOW');
        await pauseFor(1_000);
      }
    }
  }

  // ---------------------------------------------------------------- requests

  const json = (body: unknown, status = 200) =>
    Response.json(body, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
  const ACTIONS = {
    start: { work: start, perHour: 30 },
    prepare: { work: prepare, perHour: 120 },
    step: { work: step, perHour: 120 },
    open: { work: open, perHour: 120 },
  };
  const handler = (name: keyof typeof ACTIONS) => async (request: Request) => {
    if (request.method !== 'POST') return json({ error: 'BAD_REQUEST' }, 405);
    try {
      const ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'unknown';
      if (!limiter(`${name} ${ip}`, ACTIONS[name].perHour, 3_600, now())) throw new Refused('TOO_MANY_REQUESTS');
      const text = await request.text();
      if (text.length > 60_000) throw new Refused('BAD_REQUEST');
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        throw new Refused('BAD_REQUEST');
      }
      if (typeof body !== 'object' || body === null) throw new Refused('BAD_REQUEST');
      return json(await ACTIONS[name].work(body as Record<string, unknown>, ip));
    } catch (error) {
      if (error instanceof Refused) return json({ error: error.code }, STATUS[error.code]);
      console.error(`demo ${name}: ${error instanceof Error ? error.name : 'unknown error'}`);
      return json({ error: 'NETWORK' satisfies DemoError }, STATUS.NETWORK);
    }
  };

  return { start: handler('start'), prepare: handler('prepare'), step: handler('step'), open: handler('open'), usage };
}
