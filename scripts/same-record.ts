// Does the public record show who won? This makes the transactions for a fair test on the demo contract (chain 97).
//   npx hardhat run scripts/same-record.ts        then: node scripts/same-record-check.ts
//
// Four companies, each sealed twice: first by somebody who only guessed it, then by its real introducer. Clients 1 to 4
// are those companies, and each names its real introducer. Client 0 is another company and names nobody. So every real
// introducer wins once and loses four times from the same wallet and place, and every guesser is right once and still
// gets nothing. Whatever differs in public can only come from winning. Uses new wallets and about 0.026 test BNB from the
// deployer, of which the deposits of 0.008 stay in wallets that are then forgotten.
import { createHmac, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import {
  type Hex,
  type LocalAccount,
  type TransactionReceipt,
  createWalletClient,
  encodeFunctionData,
  fallback,
  http,
  keccak256,
  parseAbi,
  parseEther,
  parseEventLogs,
  toHex,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { bscTestnet } from 'viem/chains';

import { signJoin } from '../server/identity.js';
import { RPCS, connect, zama } from '../server/live.js';
import { DEMO } from '../shared/contracts.js';
import { type SealKind, sealable } from '../shared/sealable.js';
import { secret } from './secret.js';

const CUTIN: Hex = DEMO;
const TOKEN: Hex = '0xbD875FBC6048461f703691793049Da082CeF9e78';
const USDC: Hex = '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC';
const USD = 1_000_000n;
const PAYMENT = 1_000n * USD;
const DEPOSIT = parseEther('0.001');
const PLACES = [0, 1, 2, 3, 4, 5, 6, 7];
/** Client n's real introducer. The guesser of the same company is just before it. */
const realOne = (n: number) => 2 * n - 1;
const abi = parseAbi([
  'function introduce(bytes32 encId, bytes proof) payable returns (uint256)',
  'function join(bytes32 encId, bytes proof, bytes32 encIntroducer, bytes introducerProof, bytes32 companyTag, uint256 expiry, bytes signature) returns (uint256)',
  'function check(uint256 client, uint256 max)',
  'function pay(bytes32 encAmount, bytes proof)',
  'function claim(uint256 client, uint256 introduction)',
  'function claimBatch(uint256 client, uint256 from, uint256 max)',
  'function claimCashback(uint256 client)',
  'event Introduced(uint256 indexed introduction, address indexed owner, uint64 expiresAt)',
  'event Joined(uint256 indexed client, address indexed wallet, uint256 start, uint256 upTo)',
  'event Claimed(uint256 indexed client, uint256 indexed introduction, address indexed owner, bytes32 amount)',
  'event CashbackClaimed(uint256 indexed client, address indexed wallet, bytes32 amount)',
]);
const money = parseAbi([
  'function mint(address to, uint256 amount)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function wrap(address to, uint256 amount) returns (bytes32)',
  'function setOperator(address operator, uint48 until)',
]);

const pub = connect();
if ((await pub.getChainId()) !== 97) throw new Error('Only for BSC testnet (97)');
const gasPrice = await pub.getGasPrice();
const transport = fallback(RPCS.map((url) => http(url)));
const began = Date.now();
const say = (text: string) => {
  console.log(`${((Date.now() - began) / 1000).toFixed(0).padStart(4)} s  ${text}`);
};

/** A wallet that sends one transaction after another and counts them itself, because public nodes lag. */
async function sender(account: LocalAccount) {
  const wallet = createWalletClient({ account, chain: bscTestnet, transport });
  let nonce = await pub.getTransactionCount({ address: account.address, blockTag: 'pending' });
  return async (to: Hex, data: Hex | undefined, gas: bigint, value = 0n): Promise<TransactionReceipt> => {
    const raw = await wallet.signTransaction({ type: 'legacy', to, data, gas, gasPrice, value, nonce: nonce++ });
    const hash = keccak256(raw);
    await pub.sendRawTransaction({ serializedTransaction: raw });
    for (const start = Date.now(); Date.now() - start < 60_000;) {
      const receipt = await pub.getTransactionReceipt({ hash }).catch(() => undefined);
      if (receipt?.status === 'reverted') throw new Error(`Refused: ${hash}`);
      if (receipt) return receipt;
      await new Promise((r) => setTimeout(r, 700));
    }
    throw new Error(`Not confirmed: ${hash}`);
  };
}
type Send = Awaited<ReturnType<typeof sender>>;
const seen = (receipt: TransactionReceipt) => parseEventLogs({ abi, logs: receipt.logs });

const sdk = zama(pub);
const seal = async (value: bigint, type: SealKind, user: Hex) => {
  const attempt = () => sdk.encrypt({ values: [sealable(value, type)], contractAddress: CUTIN, userAddress: user });
  const e = await attempt().catch(attempt); // encrypting sends nothing, so a second try is safe
  return [e.encryptedValues[0], e.inputProof] as const;
};

const deployer = await sender(privateKeyToAccount(await secret('CUTIN_DEPLOYER_KEY')));
const signer = privateKeyToAccount(await secret('CUTIN_DEMO_IDENTITY_SIGNER_KEY'));
const people = (n: number) => Array.from({ length: n }, () => privateKeyToAccount(generatePrivateKey()));
const introducers = people(8);
const clients = people(5);
const label = randomBytes(4).toString('hex');
const company = (n: number) => `same-record-${label}-${String(n)}.example`;
const idOf = (domain: string) => BigInt(keccak256(toHex(`cutin:v1:${domain}`)).slice(0, 34));

// All at once: the deployer's transactions are numbered in order, so none waits for another.
await Promise.all([
  ...introducers.map((a) => deployer(a.address, undefined, 21_000n, DEPOSIT + parseEther('0.0001'))),
  ...clients.map((a) => deployer(a.address, undefined, 21_000n, parseEther('0.0035'))),
]);
say('thirteen new wallets have test BNB');

const names = await Promise.all(
  introducers.map((a, n) => seal(idOf(company(Math.floor(n / 2) + 1)), 'euint128', a.address)),
);
const numbers: bigint[] = [];
for (const [n, a] of introducers.entries()) {
  const receipt = await (
    await sender(a)
  )(CUTIN, encodeFunctionData({ abi, functionName: 'introduce', args: names[n] }), 500_000n, DEPOSIT);
  for (const e of seen(receipt)) if (e.eventName === 'Introduced') numbers.push(e.args.introduction);
}
if (numbers.some((n, i) => n !== numbers[0] + BigInt(i))) throw new Error('Somebody sealed in between: run it again');
say(`sealed introductions ${numbers.join(', ')}`);

type Tx = { hash: Hex; gas: string };
const tx = (r: TransactionReceipt): Tx => ({ hash: r.transactionHash, gas: String(r.gasUsed) });
async function whole(n: number) {
  const { address } = clients[n];
  const send: Send = await sender(clients[n]);
  const encrypted = Promise.all([
    seal(idOf(company(n)), 'euint128', address),
    seal(n ? BigInt(introducers[realOne(n)].address) : 0n, 'eaddress', address),
    seal(PAYMENT, 'euint64', address),
    seal(PAYMENT, 'euint64', address),
  ]);
  const until = Math.floor(Date.now() / 1000) + 3_600;
  const pay3 = PAYMENT * 3n;
  await send(USDC, encodeFunctionData({ abi: money, functionName: 'mint', args: [address, pay3] }), 120_000n);
  await send(USDC, encodeFunctionData({ abi: money, functionName: 'approve', args: [TOKEN, pay3] }), 90_000n);
  await send(TOKEN, encodeFunctionData({ abi: money, functionName: 'wrap', args: [address, pay3] }), 600_000n);
  await send(TOKEN, encodeFunctionData({ abi: money, functionName: 'setOperator', args: [CUTIN, until] }), 90_000n);
  const [id, named, first, second] = await encrypted;

  const companyTag = toHex(createHmac('sha256', randomBytes(32)).update(company(n)).digest());
  const expiry = BigInt(Math.floor(Date.now() / 1000) + 600);
  const signature = await signJoin(signer, 97, CUTIN, { client: address, encryptedId: id[0], companyTag, expiry });
  const joined = await send(
    CUTIN,
    encodeFunctionData({ abi, functionName: 'join', args: [...id, ...named, companyTag, expiry, signature] }),
    1_900_000n,
  );
  const event = seen(joined).find((e) => e.eventName === 'Joined');
  if (event?.eventName !== 'Joined') throw new Error('No Joined event');
  const { client, start, upTo } = event.args;
  const call = (data: Hex, gas: bigint) => send(CUTIN, data, gas);
  if (upTo - start > 25n) throw new Error('Too many live names: run it again later');
  const check = await call(encodeFunctionData({ abi, functionName: 'check', args: [client, 25n] }), 6_000_000n);
  const pay = (sealed: readonly [Hex, Hex]) =>
    call(encodeFunctionData({ abi, functionName: 'pay', args: sealed }), 1_400_000n);
  const payment = await pay(first);
  const batch = await call(
    encodeFunctionData({ abi, functionName: 'claimBatch', args: [client, numbers[0], 8n] }),
    6_500_000n,
  );
  const payment2 = await pay(second);
  const singles: TransactionReceipt[] = [];
  for (const i of numbers)
    singles.push(await call(encodeFunctionData({ abi, functionName: 'claim', args: [client, i] }), 900_000n));
  const cashback = await call(encodeFunctionData({ abi, functionName: 'claimCashback', args: [client] }), 900_000n);
  say(`client ${String(n)} is done`);
  const amounts = (r: TransactionReceipt) => seen(r).flatMap((e) => (e.eventName === 'Claimed' ? [e.args.amount] : []));
  const back = seen(cashback).flatMap((e) => (e.eventName === 'CashbackClaimed' ? [e.args.amount] : []));
  return {
    n,
    client: String(client),
    start: String(start),
    txs: { join: tx(joined), check: tx(check), pay: tx(payment), claimBatch: tx(batch), payAgain: tx(payment2) },
    singles: singles.map(tx),
    cashback: tx(cashback),
    handles: { batch: amounts(batch), singles: singles.flatMap(amounts), cashback: back[0] },
  };
}
// Client 0 goes first and alone: a wallet's first private amount ever costs more, whoever gets it.
const runs = [await whole(0), ...(await Promise.all([1, 2, 3, 4].map(whole)))];

// The truth, opened by the only people who can: each introducer opens all ten of its own amounts.
async function openAll(reader: LocalAccount, handles: Hex[]) {
  const mine = zama(pub, reader);
  for (const start = Date.now(); ;) {
    try {
      const values = await mine.decryption.decryptValues(
        handles.map((encryptedValue) => ({ encryptedValue, contractAddress: CUTIN })),
      );
      return handles.map((h) => Number(values[h] as bigint) / 1e6);
    } catch (error) {
      if (Date.now() - start > 120_000) throw error;
      await new Promise((r) => setTimeout(r, 2_000));
    }
  }
}
const [opened, cashbacks] = await Promise.all([
  Promise.all(
    PLACES.map((p) =>
      openAll(
        introducers[p],
        runs.flatMap((r) => [r.handles.batch[p], r.handles.singles[p]]),
      ),
    ),
  ),
  Promise.all(runs.map((r) => openAll(clients[r.n], [r.handles.cashback]))),
]);
say('everyone opened their own amounts');
const wrong: string[] = [];
const result = {
  recordedAt: new Date().toISOString(),
  chainId: 97,
  contract: CUTIN,
  token: TOKEN,
  introductions: numbers.map(String),
  introducers: introducers.map((a) => a.address),
  runs: runs.map(({ n, client, start, txs, singles, cashback }) => {
    const got = PLACES.map((p) => ({ batch: opened[p][n * 2], single: opened[p][n * 2 + 1] }));
    got.forEach((g, p) => {
      const expected = n && p === realOne(n) ? 40 : 0;
      if (g.batch !== expected || g.single !== expected) wrong.push(`client ${String(n)}, place ${String(p)}`);
    });
    if (cashbacks[n][0] !== (n ? 20 : 0)) wrong.push(`cashback of client ${String(n)}`);
    return {
      client,
      start,
      wallet: clients[n].address,
      winner: n ? realOne(n) : null,
      guesser: n ? realOne(n) - 1 : null,
      got,
      txs,
      singles,
      cashback,
    };
  }),
};
if (wrong.length) console.log('WRONG AMOUNTS:', wrong);
writeFileSync('docs/same-record.json', `${JSON.stringify(result, null, 2)}\n`);
say(wrong.length ? 'finished with wrong amounts' : 'finished, all amounts are right');
process.exit(wrong.length ? 1 : 0);
