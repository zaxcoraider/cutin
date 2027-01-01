// One full real flow of CutIn: deploy, two introducers, a signed join, a payment, claims, and real decryption.
//
//   PLAN=1 npx hardhat run scripts/testnet-run.ts --network bscTestnet   shows wallets and cost, sends nothing
//   npx hardhat run scripts/testnet-run.ts --network bscTestnet          the real run (test BNB only)
//   npx hardhat run scripts/testnet-run.ts                               a local rehearsal without encryption
//
// Finished steps are saved in deployments-public/bsc-testnet.json, so a stopped run continues where it was.
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

import { MemoryStorage, ZamaSDK } from '@zama-fhe/sdk';
import { bscTestnet } from '@zama-fhe/sdk/chains';
import { node } from '@zama-fhe/sdk/node';
import { createConfig } from '@zama-fhe/sdk/viem';
import { network } from 'hardhat';
import {
  type Hex,
  formatEther,
  formatUnits,
  getAddress,
  pad,
  parseAbi,
  parseEther,
  parseEventLogs,
  toEventSelector,
  toHex,
} from 'viem';

import { type SealKind, sealable } from '../shared/sealable.js';

const [DEPLOYER, SIGNER, FIRM, RIGHT, WRONG, CLIENT, PAYER] = [0, 1, 2, 3, 4, 5, 6];
const NAMES = [
  'deployer',
  'identity signer',
  'firm',
  'introducer A (named)',
  'introducer B (guesser)',
  'client',
  'client second wallet',
];
const CUSDC = getAddress('0xbD875FBC6048461f703691793049Da082CeF9e78'); // checked against Zama's registry and docs
const USDC = getAddress('0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC');
const USD = 1_000_000n;
const SETTINGS = {
  feeBps: 400n,
  cashbackBps: 100n,
  deposit: parseEther('0.001'),
  maxActive: 10n,
  lifetime: 14n * 86_400n,
};
const PAYMENT = 1_000n * USD;
const WRAPPED = 1_500n * USD;
const TOO_MUCH = 5_000n * USD;
const FUNDING: Record<number, bigint> = {
  [FIRM]: parseEther('0.002'),
  [RIGHT]: parseEther('0.002'),
  [WRONG]: parseEther('0.002'),
  [CLIENT]: parseEther('0.002'),
  [PAYER]: parseEther('0.003'),
};

const connection = await network.create();
const { fhevm, viem } = connection;
const live = connection.networkName === 'bscTestnet';
const pub = await viem.getPublicClient();
const wallets = await viem.getWalletClients();
const address = (i: number) => wallets[i].account.address;
const chainId = await pub.getChainId();
if (chainId !== (live ? 97 : 31337)) throw new Error(`Wrong chain: ${chainId}`);
const gasPrice = await pub.getGasPrice();

// ---------------------------------------------------------------- saved progress

type Tx = { step: string; hash: Hex; gas: string; block: string; costWei: string };
type Decryption = {
  what: string;
  reader: string;
  ok: boolean;
  expected: string;
  got: string;
  seconds: number;
  tries: number;
};
type State = {
  cutIn?: Hex;
  deployHash?: Hex;
  startedAt: string;
  txs: Tx[];
  decryptions: Decryption[];
  encryptSeconds: Record<string, number>;
};
const FILE = 'deployments-public/bsc-testnet.json';
const state: State =
  live && existsSync(FILE)
    ? (JSON.parse(readFileSync(FILE, 'utf8')) as State)
    : { startedAt: new Date().toISOString(), txs: [], decryptions: [], encryptSeconds: {} };
const save = () => {
  if (!live) return;
  mkdirSync('deployments-public', { recursive: true });
  writeFileSync(FILE, JSON.stringify(state, null, 2) + '\n');
};

// ---------------------------------------------------------------- wallets and cost

console.log(`Network: ${connection.networkName}, chain ${chainId}, gas price ${Number(gasPrice) / 1e9} gwei`);
const balances = await Promise.all(wallets.slice(0, 7).map((w) => pub.getBalance({ address: w.account.address })));
console.table(NAMES.map((name, i) => ({ wallet: name, address: address(i), BNB: formatEther(balances[i]) })));
if (process.env.PLAN) process.exit(0);

// ---------------------------------------------------------------- sending

/** Runs a transaction once. A step that is already saved is not sent again. */
async function step(
  name: string,
  from: number,
  send: (o: { gas?: bigint; gasPrice: bigint }) => Promise<Hex>,
  estimate?: () => Promise<bigint>,
) {
  const done = state.txs.find((t) => t.step === name);
  if (done) return pub.getTransactionReceipt({ hash: done.hash });
  const gas = estimate ? ((await estimate()) * 12n) / 10n : undefined; // 20% spare: exact estimates have failed before
  const hash = await send({ gas, gasPrice });
  const receipt = await pub.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`${name} failed on-chain: ${hash}`);
  state.txs.push({
    step: name,
    hash,
    gas: String(receipt.gasUsed),
    block: String(receipt.blockNumber),
    costWei: String(receipt.gasUsed * receipt.effectiveGasPrice),
  });
  save();
  console.log(`  ok  ${name.padEnd(46)} by ${NAMES[from].padEnd(22)} gas ${receipt.gasUsed}  ${hash}`);
  return receipt;
}
type Call = { address: Hex; abi: readonly unknown[]; functionName: string; args?: readonly unknown[]; value?: bigint };
const call = (name: string, from: number, c: Call) =>
  step(
    name,
    from,
    (o) => wallets[from].writeContract({ ...c, ...o } as never),
    () => pub.estimateContractGas({ ...c, account: wallets[from].account } as never),
  );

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
async function encrypt(what: string, by: number, type: SealKind, value: bigint, user: number, contract: Hex) {
  const start = Date.now();
  const input = { contractAddress: contract, userAddress: address(user) };
  let out: { handle: Hex; proof: Hex };
  if (live) {
    const e = await sdkOf(by).encrypt({ values: [sealable(value, type)], ...input });
    out = { handle: e.encryptedValues[0], proof: e.inputProof };
  } else if (type === 'eaddress') {
    const e = await fhevm.helpers.encryptAddress({ value: pad(toHex(value), { size: 20 }), ...input });
    out = { handle: e.externalEaddress, proof: e.inputProof };
  } else if (type === 'euint64') {
    const e = await fhevm.helpers.encryptUint64({ value, ...input });
    out = { handle: e.externalEuint64, proof: e.inputProof };
  } else {
    const e = await fhevm.helpers.encryptUint128({ value, ...input });
    out = { handle: e.externalEuint128, proof: e.inputProof };
  }
  state.encryptSeconds[what] = (Date.now() - start) / 1000;
  return out;
}
const decryptOnce = async (handle: Hex, contract: Hex, reader: number) => {
  if (!live)
    return fhevm.helpers.decryptUint64({ euint64: handle, contractAddress: contract, userAddress: address(reader) });
  const values = await sdkOf(reader).decryption.decryptValues([{ encryptedValue: handle, contractAddress: contract }]);
  const value = values[handle];
  if (typeof value !== 'bigint') throw new Error('Expected a number from the decryption');
  return value;
};
const failures: string[] = [];
/** A continued run keeps the first good result and its timing. */
const passed = (what: string, reader: number) =>
  state.decryptions.some((d) => d.ok && d.what === what && d.reader === NAMES[reader]);
const text = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e)).split('\n')[0].slice(0, 200);
function record(d: Decryption) {
  state.decryptions = state.decryptions.filter((x) => x.what !== d.what || x.reader !== d.reader);
  state.decryptions.push(d);
  save();
  if (!d.ok) failures.push(`${d.what} by ${d.reader}: expected ${d.expected}, got ${d.got}`);
  console.log(
    `  ${d.ok ? 'ok ' : 'BAD'} ${d.what} | ${d.reader} | expected ${d.expected} | got ${d.got} | ${d.seconds.toFixed(1)}s, ${d.tries} tries`,
  );
}
/** Decrypts as the right person. Waits up to 3 minutes, because results are computed after the transaction. */
async function expectValue(what: string, handle: Hex, contract: Hex, reader: number, expected: bigint) {
  if (passed(what, reader)) return;
  const start = Date.now();
  let got: string;
  let tries = 0;
  let ok = false;
  do {
    if (tries > 0) await new Promise((r) => setTimeout(r, 4_000));
    tries++;
    try {
      const value = await decryptOnce(handle, contract, reader);
      got = `$${formatUnits(value, 6)}`;
      ok = value === expected;
      break;
    } catch (e) {
      got = text(e);
    }
  } while (Date.now() - start < 180_000);
  record({
    what,
    reader: NAMES[reader],
    ok,
    expected: `$${formatUnits(expected, 6)}`,
    got,
    seconds: (Date.now() - start) / 1000,
    tries,
  });
}
/** Decrypts as the wrong person. This must be refused. */
async function expectRefused(what: string, handle: Hex, contract: Hex, reader: number) {
  if (passed(what, reader)) return;
  const start = Date.now();
  let got: string;
  let ok = false;
  try {
    got = `$${formatUnits(await decryptOnce(handle, contract, reader), 6)}`;
  } catch (e) {
    got = text(e);
    // An outage must not count as a refusal, so only the access errors of the SDK and the simulator are accepted.
    ok = /^(NotEntitledError|AclUserDecryptionError)/.test(got);
  }
  record({ what, reader: NAMES[reader], ok, expected: 'refused', got, seconds: (Date.now() - start) / 1000, tries: 1 });
}

// ---------------------------------------------------------------- the flow

let token: Hex = CUSDC;
let usdc: Hex = USDC;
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
  'function confidentialBalanceOf(address account) view returns (bytes32)',
]);

console.log('\nDeploy');
if (!state.cutIn) {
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
    { gasPrice, gas: 3_500_000n }, // needs about 2.86M
  );
  // Saved before waiting, so a lost connection cannot cause a second deployment.
  state.cutIn = contract.address;
  state.deployHash = deploymentTransaction.hash;
  save();
}
const { deployHash } = state;
if (!deployHash) throw new Error('The deployment transaction is missing from the saved progress');
await step('deploy CutIn', DEPLOYER, () => Promise.resolve(deployHash));
const cutIn = await viem.getContractAt('CutIn', state.cutIn);
console.log(`  CutIn is at ${cutIn.address}`);
const onCutIn = (functionName: string, args: readonly unknown[], value?: bigint): Call => ({
  address: cutIn.address,
  abi: cutIn.abi,
  functionName,
  args,
  value,
});

console.log('\nTest BNB for each wallet');
for (const [i, value] of Object.entries(FUNDING))
  await step(`fund ${NAMES[Number(i)]}`, DEPLOYER, (o) =>
    wallets[DEPLOYER].sendTransaction({ to: address(Number(i)), value, gasPrice: o.gasPrice }),
  );

const has = (name: string) => state.txs.some((t) => t.step === name);
const companyId = (domain: string) =>
  BigInt('0x' + createHash('sha256').update(domain.trim().toLowerCase()).digest('hex').slice(0, 32));

console.log('\nIntroductions');
for (const [name, who, domain] of [
  // B guesses the right company and is first. Only A is named by the client.
  ['introduce (the guesser, first)', WRONG, 'acme.example'],
  ['introduce (the real introducer)', RIGHT, 'acme.example'],
] as const) {
  if (has(name)) continue;
  const e = await encrypt(name, who, 'euint128', companyId(domain), who, cutIn.address);
  await call(name, who, onCutIn('introduce', [e.handle, e.proof], SETTINGS.deposit));
}

console.log('\nJoin');
if (!has('join')) {
  // This part plays the identity server: it encrypts the ID for the client's wallet and signs it.
  const domain = 'acme.example';
  const e = await encrypt('join', SIGNER, 'euint128', companyId(domain), CLIENT, cutIn.address);
  // And this part plays the client's browser: it encrypts who introduced it.
  const named = await encrypt(
    'join: who introduced',
    CLIENT,
    'eaddress',
    BigInt(address(RIGHT)),
    CLIENT,
    cutIn.address,
  );
  const expiry = (await pub.getBlock()).timestamp + 600n;
  const tag: Hex = `0x${createHmac('sha256', randomBytes(32)).update(domain).digest('hex')}`; // throwaway secret for this run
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
    message: { client: address(CLIENT), encryptedId: e.handle, companyTag: tag, expiry },
  });
  await call('join', CLIENT, onCutIn('join', [e.handle, e.proof, named.handle, named.proof, tag, expiry, signature]));
}
await call('check', DEPLOYER, onCutIn('check', [0n, 25n]));
await call('linkWallet', CLIENT, onCutIn('linkWallet', [address(PAYER)]));
await call('acceptLink', PAYER, onCutIn('acceptLink', [0n]));

console.log('\nTest USDC, then the payment');
await call('mint test USDC', PAYER, {
  address: usdc,
  abi: erc20,
  functionName: 'mint',
  args: [address(PAYER), WRAPPED],
});
await call('approve the wrapper', PAYER, {
  address: usdc,
  abi: erc20,
  functionName: 'approve',
  args: [token, WRAPPED],
});
const wrapped = await call('wrap into cUSDCMock', PAYER, {
  address: token,
  abi: wrapper,
  functionName: 'wrap',
  args: [address(PAYER), WRAPPED],
});
const until = Number((await pub.getBlock()).timestamp) + 3600;
await call('allow CutIn to move cUSDCMock (1 hour)', PAYER, {
  address: token,
  abi: wrapper,
  functionName: 'setOperator',
  args: [cutIn.address, until],
});
const pay = async (name: string, amount: bigint) => {
  const e = has(name) ? undefined : await encrypt(name, PAYER, 'euint64', amount, PAYER, cutIn.address);
  return call(name, PAYER, onCutIn('pay', e ? [e.handle, e.proof] : []));
};
type Receipt = Awaited<ReturnType<typeof step>>;
const amountIn = (receipt: Receipt, owner?: Hex) => {
  const event = parseEventLogs({ abi: cutIn.abi, logs: receipt.logs }).find(
    (e) => 'amount' in e.args && (!owner || ('owner' in e.args && e.args.owner === owner)),
  );
  if (!event) throw new Error('No CutIn amount in this transaction');
  return (event.args as unknown as { amount: Hex }).amount;
};
const paid = amountIn(await pay('pay $1,000', PAYMENT));

console.log('\nClaims (the loser first, both sent by the deployer)');
const paidB = await call('claim for introducer B (guesser)', DEPLOYER, onCutIn('claim', [0n, 0n]));
const loser = amountIn(paidB);
const paidA = await call('claim for introducer A (named)', DEPLOYER, onCutIn('claim', [0n, 1n]));
const winner = amountIn(paidA);
const cashback = amountIn(await call('claim cashback', DEPLOYER, onCutIn('claimCashback', [0n])));
const firm = amountIn(await call('firm withdraws', FIRM, onCutIn('firmWithdraw', [])));

console.log('\nEach person decrypts their own result');
const balanceOf = (i: number) =>
  pub.readContract({ address: token, abi: wrapper, functionName: 'confidentialBalanceOf', args: [address(i)] });
/** What a reused wallet already had, read from the calculation that first added to it. New wallets had nothing. */
const ADDED = toEventSelector('FheAdd(address,bytes32,bytes32,bytes1,bytes32)');
async function hadBefore(i: number, receipt: Receipt) {
  if (!live) return 0n;
  const adds = receipt.logs.filter((l) => l.topics[0] === ADDED && l.topics[1] === pad(token).toLowerCase());
  for (const add of adds) {
    const before: Hex = `0x${add.data.slice(2, 66)}`;
    const value = await decryptOnce(before, token, i).catch(() => undefined); // refused: somebody else's number
    if (value !== undefined) {
      console.log(`  ${NAMES[i]} already had $${formatUnits(value, 6)} from an earlier run`);
      return value;
    }
  }
  return 0n;
}
const hadA = await hadBefore(RIGHT, paidA);
const hadB = await hadBefore(WRONG, paidB);
const hadPayer = await hadBefore(PAYER, wrapped);
await expectValue('payment that really moved', paid, cutIn.address, PAYER, PAYMENT);
await expectValue('fee received (4%)', winner, cutIn.address, RIGHT, 40n * USD);
await expectValue('fee received (none)', loser, cutIn.address, WRONG, 0n);
await expectValue('cashback received (1%)', cashback, cutIn.address, CLIENT, 10n * USD);
await expectValue('firm share received (95%)', firm, cutIn.address, FIRM, 950n * USD);
await expectValue('token balance of introducer A', await balanceOf(RIGHT), token, RIGHT, hadA + 40n * USD);
await expectValue('token balance of introducer B', await balanceOf(WRONG), token, WRONG, hadB);

console.log('\nOther people try to decrypt the winner result');
for (const i of [WRONG, FIRM, CLIENT, DEPLOYER]) await expectRefused("introducer A's fee", winner, cutIn.address, i);

console.log('\nA payment larger than the balance ($5,000)');
const moved = amountIn(await pay('pay $5,000 with only $500', TOO_MUCH));
const again = amountIn(await call('pay out everyone', DEPLOYER, onCutIn('payOut', [0n])), getAddress(address(RIGHT)));
await expectValue('too large: amount that moved', moved, cutIn.address, PAYER, 0n);
await expectValue(
  'too large: payer balance unchanged',
  await balanceOf(PAYER),
  token,
  PAYER,
  hadPayer + WRAPPED - PAYMENT,
);
await expectValue('too large: new fee for introducer A', again, cutIn.address, RIGHT, 0n);
await expectValue('too large: unpaid cashback', await cutIn.read.unpaidCashbackOf([0n]), cutIn.address, CLIENT, 0n);
await expectValue('too large: unpaid firm share', await cutIn.read.unpaidFirm(), cutIn.address, FIRM, 0n);

for (const sdk of sdks.values()) sdk.terminate();
const gas = state.txs.reduce((sum, t) => sum + BigInt(t.gas), 0n);
const wei = state.txs.reduce((sum, t) => sum + BigInt(t.costWei), 0n);
console.log(`\n${state.txs.length} transactions, ${gas} gas, ${formatEther(wei)} BNB in gas`);
console.log(failures.length ? `FAILED CHECKS:\n${failures.join('\n')}` : 'All checks passed');
process.exit(failures.length ? 1 : 0); // the SDK keeps worker threads alive
