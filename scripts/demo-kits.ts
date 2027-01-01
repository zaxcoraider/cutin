// The wallets of the live demo: three per run (Ana, Ben, the client), because a client wallet can join only once.
//   PART=status  npx hardhat run scripts/demo-kits.ts --network bscTestnet     which wallets are ready or used
//   PART=plan    KITS=20 ...    what it would cost. Sends nothing
//   PART=prepare KITS=20 ...    makes sure that 20 unused runs are ready. Safe to stop and start again
//   PART=sweep   ...            gets deposits back, and sends the test BNB left in used wallets to the deployer
// The seed and the deployer key come from Hardhat's encrypted keystore. Only addresses and amounts are printed.
import hre, { network } from 'hardhat';
import { configVariable } from 'hardhat/config';
import { type Hex, encodeFunctionData, formatEther, parseAbi, zeroHash } from 'viem';

import { DEMO_SEED, OLD_DEMO_SEED } from '../hardhat.config.js';
import { FUNDING, ROLES, countKits, isFree, kitWallets, readyCheck } from '../server/demo-kits.js';
import { DEMO } from '../shared/contracts.js';
import { PAYMENT } from '../shared/demo.js';
import { ownNames } from '../shared/own-names.js';

// OLD=1 looks at the first demo contract and its own wallets, to get their test BNB back.
const isOld = process.env.OLD === '1';
const CONTRACT: Hex = isOld ? '0xF4EA4fec3425f507f05237a117Ec6ba87A1a2680' : DEMO;
const SEED = isOld ? OLD_DEMO_SEED : DEMO_SEED;
const PART = process.env.PART ?? 'status';
const KITS = Number(process.env.KITS ?? 0);
const DOLLARS = BigInt(PAYMENT) * 1_000_000n;
const OPERATOR_UNTIL = 1_772_323_200 + 366 * 86_400; // March 2, 2027
const GAS = { send: 21_000n, wrap: 480_000n, approve: 90_000n, refund: 70_000n };

const abi = parseAbi([
  'function token() view returns (address)',
  'function underlying() view returns (address)',
  'function mint(address to, uint256 amount)',
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address, address) view returns (uint256)',
  'function approve(address, uint256) returns (bool)',
  'function wrap(address to, uint256 amount) returns (bytes32)',
  'function confidentialBalanceOf(address) view returns (bytes32)',
  'function setOperator(address operator, uint48 until)',
  'function depositAmount() view returns (uint256)',
  'function introductionCount() view returns (uint256)',
  'function activeIntroductions(address) view returns (uint256)',
  'function introductionInfo(uint256) view returns (address owner, uint64 expiresAt, bool depositRefunded)',
  'function refundDeposit(uint256 introduction)',
]);

const { viem, networkName } = await network.create();
const pub = await viem.getPublicClient();
if (networkName !== 'bscTestnet' || (await pub.getChainId()) !== 97) throw new Error('Only for BSC testnet (97)');
const [deployer] = await viem.getWalletClients();
const me = deployer.account.address;
const seed = await hre.hooks.runHandlerChain('configurationVariables', 'fetchValue', [configVariable(SEED)], () =>
  Promise.reject(new Error(`${SEED} is not in the keystore: run scripts/create-wallets.ts`)),
);
const wallets = kitWallets(Buffer.from(seed.slice(2), 'hex'));
const token = await pub.readContract({ address: CONTRACT, abi, functionName: 'token' });
const usdc = await pub.readContract({ address: token, abi, functionName: 'underlying' });
const gasPrice = await pub.getGasPrice();
const bnb = (wei: bigint) => `${Number(formatEther(wei)).toFixed(5)} test BNB`;

const total = await countKits(pub, wallets, CONTRACT);
const free = (await Promise.all(Array.from({ length: total }, (_, k) => isFree(pub as never, wallets, k)))).filter(
  Boolean,
).length;
const missing = Math.max(0, KITS - free);
const perKit = ROLES.reduce((sum, r) => sum + FUNDING[r], 0n) + gasPrice * (3n * GAS.send + GAS.wrap);
const balance = await pub.getBalance({ address: me });
console.log(`network    BNB Smart Chain testnet (97), gas price ${String(Number(gasPrice) / 1e9)} gwei`);
console.log(`contract   ${CONTRACT} (demo copy)`);
console.log(`deployer   ${me}: ${bnb(balance)}`);
console.log(`runs       ${String(total)} prepared, ${String(free)} unused`);

const confirmed = async (hash: Hex) => {
  const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 90_000 });
  if (receipt.status !== 'success') throw new Error(`Failed on-chain: ${hash}`);
};

if (isOld && PART !== 'status' && PART !== 'sweep') throw new Error('The old contract is not used any more');
if (PART === 'plan' || PART === 'prepare') {
  const cost = perKit * BigInt(missing) + gasPrice * 250_000n;
  console.log(
    `to prepare ${String(missing)} runs: ${bnb(cost)} (${bnb(perKit)} each), of which most can be swept back`,
  );
  for (let kit = total; kit < total + Math.min(missing, 3); kit++)
    console.log(`  run ${String(kit)}: ${ROLES.map((r) => `${r} ${wallets(kit, r).address}`).join('  ')}`);
  if (missing > 3) console.log(`  and ${String(missing - 3)} more`);
  if (cost > balance) console.log(`NOT ENOUGH: the deployer needs ${bnb(cost - balance)} more`);

  if (PART === 'prepare' && missing) {
    if (cost > balance) throw new Error('Not enough test BNB');
    let nonce = await pub.getTransactionCount({ address: me, blockTag: 'pending' });
    const call = (to: Hex, functionName: 'mint' | 'approve' | 'wrap', args: [Hex, bigint], gas: bigint) =>
      deployer.sendTransaction({
        to,
        data: encodeFunctionData({ abi, functionName, args }),
        gas,
        gasPrice,
        nonce: nonce++,
      });
    const need = DOLLARS * BigInt(missing);
    if ((await pub.readContract({ address: usdc, abi, functionName: 'balanceOf', args: [me] })) < need)
      await confirmed(await call(usdc, 'mint', [me, need], 100_000n));
    if ((await pub.readContract({ address: usdc, abi, functionName: 'allowance', args: [me, token] })) < need)
      await confirmed(await call(usdc, 'approve', [token, need], 100_000n));

    for (let kit = total; kit < total + missing; kit++) {
      const start = Date.now();
      const client = wallets(kit, 'client');
      // Each part is skipped if an earlier, interrupted run already did it.
      const hashes: Hex[] = [];
      for (const role of ROLES) {
        const to = wallets(kit, role).address;
        if ((await pub.getBalance({ address: to })) === 0n)
          hashes.push(
            await deployer.sendTransaction({ to, value: FUNDING[role], gas: GAS.send, gasPrice, nonce: nonce++ }),
          );
      }
      const sealed = await pub.readContract({
        address: token,
        abi,
        functionName: 'confidentialBalanceOf',
        args: [client.address],
      });
      if (sealed === zeroHash) hashes.push(await call(token, 'wrap', [client.address, DOLLARS], GAS.wrap));
      await Promise.all(hashes.map(confirmed));
      // Last, because this is what marks the run as ready.
      const raw = await client.signTransaction({
        type: 'legacy',
        chainId: 97,
        to: token,
        nonce: 0,
        gas: GAS.approve,
        gasPrice,
        data: encodeFunctionData({ abi, functionName: 'setOperator', args: [CONTRACT, OPERATOR_UNTIL] }),
      });
      await confirmed(await pub.sendRawTransaction({ serializedTransaction: raw }));
      console.log(`  run ${String(kit)} ready (${((Date.now() - start) / 1000).toFixed(1)} s)`);
    }
    console.log(`deployer now has ${bnb(await pub.getBalance({ address: me }))}`);
  }
}

if (PART === 'sweep') {
  let swept = 0n;
  const at = { address: CONTRACT, abi } as const;
  const [count, deposit, { timestamp }] = await Promise.all([
    pub.readContract({ ...at, functionName: 'introductionCount' }),
    pub.readContract({ ...at, functionName: 'depositAmount' }),
    pub.getBlock(),
  ]);
  const refund = async (account: ReturnType<typeof wallets>) => {
    if (deposit === 0n) return; // the first demo contract took no deposit
    const active = await pub.readContract({ ...at, functionName: 'activeIntroductions', args: [account.address] });
    if (active === 0n) return;
    const read = (ids: bigint[]) =>
      Promise.all(ids.map((id) => pub.readContract({ ...at, functionName: 'introductionInfo', args: [id] })));
    for (const own of await ownNames(read, account.address, count, active, [], 0)) {
      if (own.refunded || own.expiresAt >= timestamp) continue;
      const raw = await account.signTransaction({
        type: 'legacy',
        chainId: 97,
        to: CONTRACT,
        data: encodeFunctionData({ abi, functionName: 'refundDeposit', args: [own.id] }),
        gas: GAS.refund,
        gasPrice,
        nonce: await pub.getTransactionCount({ address: account.address }),
      });
      await confirmed(await pub.sendRawTransaction({ serializedTransaction: raw }));
    }
  };
  const sweepKit = async (kit: number) => {
    if (await isFree(pub, wallets, kit)) return;
    if ((await pub.getTransactionCount({ address: wallets(kit, 'client').address })) < 4) {
      console.log(`  run ${String(kit)} was started but not finished: left alone, it may still be running`);
      return;
    }
    for (const role of ROLES) {
      const account = wallets(kit, role);
      if (role !== 'client') await refund(account);
      const value = (await pub.getBalance({ address: account.address })) - GAS.send * gasPrice;
      if (value <= 0n) continue;
      const raw = await account.signTransaction({
        type: 'legacy',
        chainId: 97,
        to: me,
        value,
        gas: GAS.send,
        gasPrice,
        nonce: await pub.getTransactionCount({ address: account.address }),
      });
      await confirmed(await pub.sendRawTransaction({ serializedTransaction: raw }));
      swept += value;
    }
  };
  // Different wallets, so five can go at once.
  for (let kit = 0; kit < total; kit += 5)
    await Promise.all([0, 1, 2, 3, 4].filter((k) => kit + k < total).map((k) => sweepKit(kit + k)));
  console.log(`swept back ${bnb(swept)}`);
}
if (PART === 'status' && total && !(await (await readyCheck(pub, wallets, CONTRACT))(total - 1)))
  throw new Error('Unexpected gap');
process.exit(0);
