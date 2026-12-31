// Phase 0B: the demo copy of CutIn, on BSC testnet.
//
//   PART=plan    wallets and settings, sends nothing
//   PART=story   deploy, then Ana, Ben, one client, $10,000 and one claimBatch (also three timing samples)
//   PART=load    25 more introductions, a full check of 25, a payment and a claimBatch of 8
//   PART=expiry  run at least one hour after `load`: old introductions must be skipped for a new client
//
//   PART=story npx hardhat run scripts/demo-run.ts --network bscTestnet --build-profile production
//
// Without --network it rehearses all parts locally, without encryption. Finished steps are saved in
// deployments-public/bsc-testnet-demo.json, so a stopped run continues where it was.
import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

import { MemoryStorage, ZamaSDK } from '@zama-fhe/sdk';
import { bscTestnet } from '@zama-fhe/sdk/chains';
import { node } from '@zama-fhe/sdk/node';
import { createConfig } from '@zama-fhe/sdk/viem';
import hre, { network } from 'hardhat';
import { configVariable } from 'hardhat/config';
import { type Hex, formatEther, formatUnits, keccak256, parseAbi, parseEther, parseEventLogs, toHex } from 'viem';

import { TAG_SECRET } from '../hardhat.config.js';

const DEPLOYER = 0;
const [SIGNER, FIRM, ANA, BEN, CLIENT, LOAD_CLIENT, LATE_CLIENT] = [7, 8, 9, 10, 11, 12, 13];
const NAMES: Record<number, string> = {
  [DEPLOYER]: 'deployer',
  2: 'extra introducer 1',
  3: 'extra introducer 2',
  4: 'extra introducer 3',
  5: 'extra introducer 4',
  6: 'extra introducer 5',
  [SIGNER]: 'demo identity signer',
  [FIRM]: 'demo firm',
  [ANA]: 'Ana',
  [BEN]: 'Ben',
  [CLIENT]: 'client (Harbor Studio)',
  [LOAD_CLIENT]: 'client (load test)',
  [LATE_CLIENT]: 'client (after one hour)',
};
const CROWD = [2, 3, 4, 5, 6, ANA, BEN, DEPLOYER]; // eight different owners, the most expensive case for a batch of 8
const USD = 1_000_000n;
const SETTINGS = { feeBps: 400n, cashbackBps: 100n, deposit: 0n, maxActive: 10_000n, lifetime: 3_600n };
const FUNDING: [number, bigint][] = [
  [FIRM, parseEther('0.002')],
  [ANA, parseEther('0.003')],
  [BEN, parseEther('0.003')],
  [CLIENT, parseEther('0.004')],
  [LOAD_CLIENT, parseEther('0.003')],
  [LATE_CLIENT, parseEther('0.002')],
];
const RIGHT = 'harbor-studio.example';
const WRONG = 'pine-and-co.example';

const connection = await network.create();
const { fhevm, viem, networkHelpers } = connection;
const live = connection.networkName === 'bscTestnet';
const part = process.env.PART ?? (live ? 'plan' : 'all');
const pub = await viem.getPublicClient();
const wallets = await viem.getWalletClients();
const address = (i: number) => wallets[i].account.address;
const chainId = await pub.getChainId();
if (chainId !== (live ? 97 : 31337)) throw new Error(`Wrong chain: ${chainId}`);
const gasPrice = await pub.getGasPrice();

// ---------------------------------------------------------------- saved progress

type Tx = { step: string; by: string; hash: Hex; gas: string; costWei: string; seconds: number };
type Value = {
  what: string;
  reader: string;
  contract: Hex;
  handle: Hex;
  expected: string;
  got: string;
  ok: boolean;
  seconds: number;
};
type Timing = { action: string; mined: number; readable: number; total: number };
type State = {
  cutIn?: Hex;
  deployHash?: Hex;
  startedAt: string;
  lastSealAt?: number;
  pending?: Record<string, Hex>;
  txs: Tx[];
  values: Value[];
  timings: Timing[];
  encryptSeconds: number[];
};
const FILE = 'deployments-public/bsc-testnet-demo.json';
const state: State =
  live && existsSync(FILE)
    ? (JSON.parse(readFileSync(FILE, 'utf8')) as State)
    : { startedAt: new Date().toISOString(), txs: [], values: [], timings: [], encryptSeconds: [] };
const save = () => {
  if (live) writeFileSync(FILE, JSON.stringify(state, null, 2) + '\n');
};
const failures: string[] = [];
const check = (what: string, ok: boolean, got: unknown) => {
  console.log(`  ${ok ? 'ok ' : 'BAD'} ${what}: ${String(got)}`);
  if (!ok) failures.push(`${what}: ${String(got)}`);
};

// ---------------------------------------------------------------- sending

const has = (name: string) => state.txs.some((t) => t.step === name) || state.pending?.[name] !== undefined;
/** Sends a transaction once. A step that is already saved is not sent again. */
async function step(name: string, by: number, send: () => Promise<Hex>) {
  const done = state.txs.find((t) => t.step === name);
  if (done) return pub.getTransactionReceipt({ hash: done.hash });
  const start = Date.now();
  // The hash is saved before waiting, so a stopped run never sends the same step twice.
  const pending = (state.pending ??= {});
  const hash = pending[name] ?? (await send());
  pending[name] = hash;
  save();
  const receipt = await pub.waitForTransactionReceipt({ hash, pollingInterval: live ? 500 : 50 });
  if (receipt.status !== 'success') throw new Error(`${name} failed on-chain: ${hash}`);
  Reflect.deleteProperty(pending, name);
  state.txs.push({
    step: name,
    by: NAMES[by],
    hash,
    gas: String(receipt.gasUsed),
    costWei: String(receipt.gasUsed * receipt.effectiveGasPrice),
    seconds: (Date.now() - start) / 1000,
  });
  save();
  console.log(`  ok  ${name.padEnd(40)} ${NAMES[by].padEnd(24)} gas ${receipt.gasUsed}  ${hash}`);
  return receipt;
}
type Receipt = Awaited<ReturnType<typeof step>>;
type Call = { address: Hex; abi: readonly unknown[]; functionName: string; args: readonly unknown[] };
const call = (name: string, by: number, c: Call) =>
  step(name, by, async () => {
    const gas = ((await pub.estimateContractGas({ ...c, account: wallets[by].account })) * 12n) / 10n;
    return wallets[by].writeContract({ ...c, gas, gasPrice });
  });

// ---------------------------------------------------------------- encryption (real on testnet, mocked locally)

const sdks = new Map<number, ZamaSDK>();
const sdkOf = (i: number) => {
  let sdk = sdks.get(i);
  if (!sdk) {
    // The SDK bundles its own viem version; the clients are compatible at run time but not by type.
    const config = createConfig({
      chains: [bscTestnet],
      publicClient: pub as never,
      walletClient: wallets[i] as never,
      storage: new MemoryStorage(),
      relayers: { [bscTestnet.id]: node() },
    });
    sdk = new ZamaSDK(config);
    sdks.set(i, sdk);
  }
  return sdk;
};
async function encrypt(type: 'euint64' | 'euint128', value: bigint, user: number, contract: Hex) {
  const start = Date.now();
  const input = { contractAddress: contract, userAddress: address(user) };
  let out: readonly [Hex, Hex];
  if (live) {
    // One shared SDK, so Zama's large key files are downloaded once. Encrypting sends no transaction: retrying is safe.
    const attempt = () => sdkOf(DEPLOYER).encrypt({ values: [{ value, type }], ...input });
    const e = await attempt().catch((error: unknown) => {
      console.log(`      encryption failed once, retrying: ${error instanceof Error ? error.message : 'unknown'}`);
      return attempt();
    });
    out = [e.encryptedValues[0], e.inputProof];
  } else if (type === 'euint64') {
    const e = await fhevm.helpers.encryptUint64({ value, ...input });
    out = [e.externalEuint64, e.inputProof];
  } else {
    const e = await fhevm.helpers.encryptUint128({ value, ...input });
    out = [e.externalEuint128, e.inputProof];
  }
  state.encryptSeconds.push((Date.now() - start) / 1000);
  return out;
}
/** Decrypts as the reader, retrying every second for up to 3 minutes while the result is still being computed. */
async function read(handle: Hex, contract: Hex, reader: number) {
  const start = Date.now();
  for (;;) {
    try {
      if (!live)
        return await fhevm.helpers.decryptUint64({
          euint64: handle,
          contractAddress: contract,
          userAddress: address(reader),
        });
      const values = await sdkOf(reader).decryption.decryptValues([
        { encryptedValue: handle, contractAddress: contract },
      ]);
      const value = values[handle];
      if (typeof value !== 'bigint') throw new Error('Expected a number from the decryption');
      return value;
    } catch (e) {
      if (!live || Date.now() - start > 180_000) throw e;
      await new Promise((r) => setTimeout(r, 1_000));
    }
  }
}
async function expectValue(what: string, handle: Hex, contract: Hex, reader: number, expected: bigint) {
  const known = state.values.find((v) => v.what === what);
  if (known?.ok) return;
  const start = Date.now();
  const value = await read(handle, contract, reader);
  const dollars = (v: bigint) => `$${formatUnits(v, 6)}`;
  state.values = state.values.filter((v) => v.what !== what);
  state.values.push({
    ...{ what, reader: NAMES[reader], contract, handle, expected: dollars(expected), got: dollars(value) },
    ...{ ok: value === expected, seconds: (Date.now() - start) / 1000 },
  });
  save();
  check(`${what}, read by ${NAMES[reader]}, expected ${dollars(expected)}`, value === expected, dollars(value));
}

// ---------------------------------------------------------------- plan

const used = [DEPLOYER, 2, 3, 4, 5, 6, SIGNER, FIRM, ANA, BEN, CLIENT, LOAD_CLIENT, LATE_CLIENT];
console.log(
  `Network: ${connection.networkName}, chain ${chainId}, gas price ${Number(gasPrice) / 1e9} gwei, part: ${part}`,
);
if (part === 'plan') {
  const rows = used.map(async (i) => ({
    wallet: NAMES[i],
    address: address(i),
    BNB: formatEther(await pub.getBalance({ address: address(i) })),
  }));
  console.table(await Promise.all(rows));
  process.exit(0);
}

// ---------------------------------------------------------------- contracts

let token: Hex = '0xbD875FBC6048461f703691793049Da082CeF9e78'; // Zama's cUSDCMock
let usdc: Hex = '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC';
if (!live) {
  usdc = (await viem.deployContract('TestUSDC')).address;
  token = (await viem.deployContract('TestConfidentialUSDC', [usdc])).address;
}
const erc20 = parseAbi([
  'function mint(address to, uint256 amount)',
  'function approve(address spender, uint256 amount) returns (bool)',
]);
const wrapper = parseAbi([
  'function wrap(address to, uint256 amount) returns (bytes32)',
  'function setOperator(address operator, uint48 until)',
]);

if (!state.cutIn && (part === 'story' || part === 'all')) {
  const { contract, deploymentTransaction } = await viem.sendDeploymentTransaction(
    'CutIn',
    [
      token,
      address(FIRM),
      address(SIGNER),
      SETTINGS.feeBps,
      SETTINGS.cashbackBps,
      SETTINGS.deposit,
      SETTINGS.maxActive,
      SETTINGS.lifetime,
    ],
    { gasPrice, gas: 3_500_000n },
  );
  state.cutIn = contract.address;
  state.deployHash = deploymentTransaction.hash;
  save();
}
const { cutIn: cutInAddress, deployHash } = state;
if (!cutInAddress || !deployHash) throw new Error('Run PART=story first');
await step('deploy the demo copy', DEPLOYER, () => Promise.resolve(deployHash));
const cutIn = await viem.getContractAt('CutIn', cutInAddress);
console.log(`  demo CutIn is at ${cutIn.address}`);
const onCutIn = (functionName: string, args: readonly unknown[]): Call => ({
  address: cutIn.address,
  abi: cutIn.abi,
  functionName,
  args,
});

// ---------------------------------------------------------------- actions

const companyId = (domain: string) => BigInt(keccak256(toHex(`cutin:v1:${domain}`)).slice(0, 34)); // first 128 bits
const tagSecret = live
  ? await hre.hooks.runHandlerChain('configurationVariables', 'fetchValue', [configVariable(TAG_SECRET)], () =>
      Promise.reject(new Error(`${TAG_SECRET} is not in the keystore`)),
    )
  : toHex(randomBytes(32));

async function seal(name: string, by: number, domain: string) {
  if (has(name)) return;
  const e = await encrypt('euint128', companyId(domain), by, cutIn.address);
  await call(name, by, onCutIn('introduce', e));
}
async function join(name: string, who: number, domain: string) {
  if (has(name)) return;
  const [encryptedId, proof] = await encrypt('euint128', companyId(domain), who, cutIn.address);
  const expiry = (await pub.getBlock()).timestamp + 900n;
  const companyTag: Hex = `0x${createHmac('sha256', Buffer.from(tagSecret.slice(2), 'hex'))
    .update(domain)
    .digest('hex')}`;
  const signature = await wallets[SIGNER].signTypedData({
    domain: { name: 'CutIn', version: '1', chainId, verifyingContract: cutIn.address },
    types: {
      Join: [
        { name: 'client', type: 'address' },
        { name: 'encryptedId', type: 'bytes32' },
        { name: 'companyTag', type: 'bytes32' },
        { name: 'expiry', type: 'uint256' },
      ],
    },
    primaryType: 'Join',
    message: { client: address(who), encryptedId, companyTag, expiry },
  });
  await call(name, who, onCutIn('join', [encryptedId, proof, companyTag, expiry, signature]));
}
async function getTestMoney(who: number, dollars: bigint) {
  const n = NAMES[who];
  await call(`mint test USDC: ${n}`, who, {
    address: usdc,
    abi: erc20,
    functionName: 'mint',
    args: [address(who), dollars * USD],
  });
  await call(`approve the wrapper: ${n}`, who, {
    address: usdc,
    abi: erc20,
    functionName: 'approve',
    args: [token, dollars * USD],
  });
  await call(`wrap: ${n}`, who, {
    address: token,
    abi: wrapper,
    functionName: 'wrap',
    args: [address(who), dollars * USD],
  });
  const until = Number((await pub.getBlock()).timestamp) + 3_600;
  await call(`allow CutIn for 1 hour: ${n}`, who, {
    address: token,
    abi: wrapper,
    functionName: 'setOperator',
    args: [cutIn.address, until],
  });
}
const eventsOf = (receipt: Receipt) =>
  parseEventLogs({ abi: cutIn.abi, logs: receipt.logs }).map((e) => ({
    name: e.eventName,
    args: e.args as unknown as { amount: Hex; owner?: Hex; checked?: bigint },
  }));
const amountOf = (receipt: Receipt, n = 0) => eventsOf(receipt)[n].args.amount;

/** Sends, then waits until a reader can open the result. This is the wait that a user feels. */
async function timed(
  action: string,
  name: string,
  by: number,
  c: () => Promise<Call>,
  reader: number,
  result: (r: Receipt) => Hex,
) {
  const fresh = !has(name);
  const request = fresh ? await c() : undefined;
  const start = Date.now();
  const receipt = request
    ? await call(name, by, request)
    : await step(name, by, () => Promise.reject(new Error('unreachable')));
  const mined = (Date.now() - start) / 1000;
  if (fresh) {
    await read(result(receipt), cutIn.address, reader);
    const total = (Date.now() - start) / 1000;
    state.timings.push({ action, mined, readable: total - mined, total });
    save();
    console.log(`      ${action}: mined after ${mined.toFixed(1)}s, readable ${(total - mined).toFixed(1)}s later`);
  }
  return receipt;
}
const payment = (who: number, dollars: bigint) => async () =>
  onCutIn('pay', await encrypt('euint64', dollars * USD, who, cutIn.address));
const batch = (client: bigint, from: bigint, max: bigint) => () =>
  Promise.resolve(onCutIn('claimBatch', [client, from, max]));

// ---------------------------------------------------------------- the three parts

async function story() {
  console.log('\nStory');
  for (const [i, value] of FUNDING)
    await step(`fund ${NAMES[i]}`, DEPLOYER, () =>
      wallets[DEPLOYER].sendTransaction({ to: address(i), value, gasPrice }),
    );
  await getTestMoney(CLIENT, 30_000n);
  await seal('Ana seals Harbor Studio', ANA, RIGHT);
  await seal('Ben seals Pine & Co', BEN, WRONG);
  await join('Harbor Studio joins', CLIENT, RIGHT);
  await call('compare the names', DEPLOYER, onCutIn('check', [0n, 25n]));
  const paid = await timed('pay', 'Harbor Studio pays $10,000', CLIENT, payment(CLIENT, 10_000n), CLIENT, amountOf);
  const claims = await timed(
    'claimBatch',
    'one claimBatch pays Ana and Ben',
    DEPLOYER,
    batch(0n, 0n, 8n),
    ANA,
    amountOf,
  );
  const cashback = await call('claim cashback', DEPLOYER, onCutIn('claimCashback', [0n]));
  const firm = await call('firm withdraws', FIRM, onCutIn('firmWithdraw', []));
  await expectValue('payment', amountOf(paid), cutIn.address, CLIENT, 10_000n * USD);
  await expectValue('Ana fee', amountOf(claims, 0), cutIn.address, ANA, 400n * USD);
  await expectValue('Ben fee', amountOf(claims, 1), cutIn.address, BEN, 0n);
  await expectValue('client cashback', amountOf(cashback), cutIn.address, CLIENT, 100n * USD);
  await expectValue('firm share', amountOf(firm), cutIn.address, FIRM, 9_500n * USD);
  if (live) saveStory();

  console.log('\nTwo more timing samples');
  for (const n of [2, 3]) {
    await timed('pay', `timing payment ${n}`, CLIENT, payment(CLIENT, 1_000n), CLIENT, amountOf);
    await timed('claimBatch', `timing claimBatch ${n}`, DEPLOYER, batch(0n, 0n, 8n), ANA, amountOf);
  }
}

/** The recorded demo for the website: only the story, only public data and the results each person opened. */
function saveStory() {
  const until = state.txs.findIndex((t) => t.step === 'firm withdraws') + 1;
  const recording = {
    ...{
      chainId,
      contract: cutIn.address,
      token,
      recordedAt: state.startedAt,
      label: 'Real testnet transactions, pretend people.',
    },
    settings: { feePercent: 4, cashbackPercent: 1, depositBNB: '0', lifetimeSeconds: Number(SETTINGS.lifetime) },
    people: Object.fromEntries([ANA, BEN, CLIENT, FIRM].map((i) => [NAMES[i], address(i)])),
    sealedNames: { Ana: 'Harbor Studio', Ben: 'Pine & Co' },
    transactions: state.txs
      .slice(0, until)
      .map(({ step: what, by, hash, gas, seconds }) => ({ step: what, by, hash, gas, seconds })),
    results: state.values.slice(0, 5),
  };
  writeFileSync('docs/demo-run.json', JSON.stringify(recording, null, 2) + '\n');
}

const FIRST = 2; // introductions 0 and 1 belong to the story
async function load() {
  console.log('\nLoad test: 25 more introductions from eight wallets');
  // Rounds of eight: every wallet seals once per round, so eight claims in a row have eight different owners.
  const size = live ? 4 : 1; // wallets working at the same time
  for (let round = 0; round < 25; round += CROWD.length)
    for (let i = round; i < Math.min(round + CROWD.length, 25); i += size)
      await Promise.all(
        CROWD.slice(i - round, i - round + size).map(async (by, k) => {
          const n = i + k;
          if (n < 25) await seal(`load seal ${n + 1}`, by, n === 3 ? 'load-test.example' : `crowd-${n}.example`);
        }),
      );
  state.lastSealAt ??= Number((await pub.getBlock()).timestamp);
  save();
  check(
    'introductions on the list',
    (await cutIn.read.introductionCount()) === 27n,
    await cutIn.read.introductionCount(),
  );

  await getTestMoney(LOAD_CLIENT, 10_000n);
  await join('load client joins', LOAD_CLIENT, 'load-test.example');
  const full = await call('full check of 25', DEPLOYER, onCutIn('check', [1n, 25n]));
  check('compared in one call', eventsOf(full)[0].args.checked === 25n, eventsOf(full)[0].args.checked);
  await call('check the rest', DEPLOYER, onCutIn('check', [1n, 25n]));
  const paid = await call('load client pays $10,000', LOAD_CLIENT, await payment(LOAD_CLIENT, 10_000n)());
  await expectValue('load payment', amountOf(paid), cutIn.address, LOAD_CLIENT, 10_000n * USD);

  // The matching name can sit anywhere in the first lanes, so all owners are paid until the winner is found.
  const claims = await call('claimBatch of 8', DEPLOYER, onCutIn('claimBatch', [1n, BigInt(FIRST), 8n]));
  check('claims in one call', eventsOf(claims).length === 8, eventsOf(claims).length);
  const owners = eventsOf(claims).map((e) => e.args.owner?.toLowerCase());
  check('different owners in that call', new Set(owners).size === 8, new Set(owners).size);
  for (const from of [10n, 18n, 26n])
    await call(`claimBatch from ${from}`, DEPLOYER, onCutIn('claimBatch', [1n, from, 8n]));
  const winner = CROWD[3];
  const seen: bigint[] = [];
  for (const name of ['claimBatch of 8', 'claimBatch from 10', 'claimBatch from 18', 'claimBatch from 26'])
    for (const e of eventsOf(await step(name, DEPLOYER, () => Promise.reject(new Error('unreachable')))))
      if (e.args.owner?.toLowerCase() === address(winner).toLowerCase())
        seen.push(await read(e.args.amount, cutIn.address, winner));
  const total = seen.reduce((a, b) => a + b, 0n);
  check(
    `${NAMES[winner]} got exactly $400 over ${seen.length} claims`,
    total === 400n * USD,
    `$${formatUnits(total, 6)}`,
  );
}

async function expiry() {
  console.log('\nExpiry: after one hour');
  const last = await cutIn.read.introductionInfo([26n]);
  if (!live) await networkHelpers.time.increase(3_601);
  const now = (await pub.getBlock()).timestamp;
  if (!has('advanceFirstLive') && now <= last[1]) throw new Error(`Too early: wait ${last[1] - now + 1n} more seconds`);
  await call('advanceFirstLive', DEPLOYER, onCutIn('advanceFirstLive', [100n]));
  check('first live introduction', (await cutIn.read.firstLive()) >= 27n, await cutIn.read.firstLive());
  await seal('Ana seals a fresh name', ANA, 'late-client.example');
  await join('late client joins', LATE_CLIENT, 'late-client.example');
  const info = await cutIn.read.clientInfo([2n]);
  check('the new client starts at', info[2] === 27n, info[2]);
  check('introductions it must check', info[3] - info[2] === 1n, info[3] - info[2]);
  const checked = await call('check for the late client', DEPLOYER, onCutIn('check', [2n, 25n]));
  // Read at the block of the transaction: a public RPC can answer from a node that is slightly behind.
  const after = await cutIn.read.clientInfo([2n], { blockNumber: checked.blockNumber });
  check('ready to pay (all checked)', after[4] === after[3], `${after[4]} of ${after[3]}`);
  let refused = '';
  try {
    await pub.simulateContract({ ...onCutIn('claimBatch', [2n, 0n, 8n]), account: address(DEPLOYER) } as never);
  } catch (e) {
    refused = String(e);
  }
  check(
    'claiming a skipped introduction is refused',
    refused.includes('NotChecked'),
    refused ? 'NotChecked' : 'it was accepted',
  );
}

try {
  if (part === 'story' || part === 'all') await story();
  if (part === 'load' || part === 'all') await load();
  if (part === 'expiry' || part === 'all') await expiry();
} catch (e) {
  console.error('STOPPED. Check the last transaction, then run the same part again.', e);
  process.exit(1); // the SDK keeps worker threads alive
}

for (const sdk of sdks.values()) sdk.terminate();
const gas = state.txs.reduce((sum, t) => sum + BigInt(t.gas), 0n);
const wei = state.txs.reduce((sum, t) => sum + BigInt(t.costWei), 0n);
console.log(`\n${state.txs.length} transactions so far, ${gas} gas, ${formatEther(wei)} BNB in gas`);
console.log(failures.length ? `FAILED CHECKS:\n${failures.join('\n')}` : 'All checks passed');
process.exit(failures.length ? 1 : 0); // the SDK keeps worker threads alive
