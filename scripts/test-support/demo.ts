// The live demo on the local FHEVM simulator: used by the tests and by scripts/demo-local.ts.
import { randomBytes } from 'node:crypto';
import { type Hex, encodeFunctionData, pad, parseAbi, parseEther, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { type DemoConfig, createDemoServer } from '../../server/demo.js';
import { type Role, kitWallets } from '../../server/demo-kits.js';
import { NEEDS } from '../../shared/demo.js';
import type { DemoError, Reader, StepAnswer, StepName } from '../../shared/demo.js';
import { USD, setup } from './cutin.js';

/** Hardhat's public test keys number 0 (the firm) and 7 (the identity signer). Worth nothing anywhere. */
const FIRM_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const SIGNER_KEY = '0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356';

/** As on the real network: a deposit, and one live name per wallet. */
const SETTINGS = { deposit: parseEther('0.001'), lifetime: 3_600n, maxActive: 1n };
export async function setupDemo(
  kits: number,
  change: Partial<DemoConfig> = {},
  settings: Partial<typeof SETTINGS> = {},
) {
  const s = await setup({ ...SETTINGS, ...settings });
  const { pub, token, usdc, cutIn, fhevm } = s;
  const seed = randomBytes(32);
  const wallets = kitWallets(seed);
  const chainId = await pub.getChainId();

  const approval = encodeFunctionData({
    abi: parseAbi(['function setOperator(address operator, uint48 until)']),
    args: [cutIn.address, 2 ** 40],
  });
  if (kits) {
    const total = BigInt(kits) * 10_000n * USD;
    await usdc.write.mint([s.address(0), total]);
    await usdc.write.approve([token.address, total]);
  }
  for (let kit = 0; kit < kits; kit++) {
    for (const role of ['ana', 'ben', 'client'] as Role[])
      await s.networkHelpers.setBalance(wallets(kit, role).address, parseEther('1'));
    const client = wallets(kit, 'client');
    await token.write.wrap([client.address, 10_000n * USD]);
    const raw = await client.signTransaction({
      type: 'legacy',
      chainId,
      to: token.address,
      nonce: 0,
      gas: 200_000n,
      gasPrice: await pub.getGasPrice(),
      data: approval,
    });
    await pub.waitForTransactionReceipt({ hash: await pub.sendRawTransaction({ serializedTransaction: raw }) });
  }

  const sent: Hex[] = [];
  // The simulator's clock runs ahead of this computer's, because every block adds at least one second.
  const clock = { ahead: Number(await s.now()) - Math.floor(Date.now() / 1000) };
  const acl = (await fhevm.getCoprocessorConfig(cutIn.address)).ACLAddress;
  const config: DemoConfig = {
    chainId,
    contract: cutIn.address,
    seed,
    wallets,
    signer: privateKeyToAccount(SIGNER_KEY),
    firm: privateKeyToAccount(FIRM_KEY),
    client: pub,
    broadcast: async (serializedTransaction) => {
      sent.push(serializedTransaction);
      await pub.sendRawTransaction({ serializedTransaction });
      await s.networkHelpers.mine(); // includes one that waited for an earlier number
    },
    seal: async (value, type, userAddress) => {
      const input = { value, contractAddress: cutIn.address, userAddress };
      if (type === 'euint64') {
        const e = await fhevm.helpers.encryptUint64(input);
        return { handle: e.externalEuint64, proof: e.inputProof };
      }
      if (type === 'eaddress') {
        const e = await fhevm.helpers.encryptAddress({ ...input, value: pad(toHex(value), { size: 20 }) });
        return { handle: e.externalEaddress, proof: e.inputProof };
      }
      const e = await fhevm.helpers.encryptUint128(input);
      return { handle: e.externalEuint128, proof: e.inputProof };
    },
    // The simulator can only sign as Hardhat's own wallets, so this asks the access list itself before looking.
    open: (handles, reader) =>
      Promise.all(
        handles.map(async (handle) => {
          const allowed = await pub.readContract({
            address: acl,
            abi: parseAbi(['function persistAllowed(bytes32,address) view returns (bool)']),
            functionName: 'persistAllowed',
            args: [handle, reader.address],
          });
          if (!allowed) throw new Error('Not allowed');
          return fhevm.cleartextDb.readUint64({ euint64: handle });
        }),
      ),
    runsPerDay: 1_000,
    gasTimes: 2n, // more would pass the limit for one transaction
    maxGasPrice: 10n ** 11n, // the simulator is dearer than the real network
    limiter: () => true,
    now: () => Math.floor(Date.now() / 1000) + clock.ahead,
    patience: { confirm: 8_000, open: 2_000, pause: 20 },
    ...change,
  };
  const demo = createDemoServer(config);
  return { ...s, demo, config, wallets, sent, clock };
}

type Answer = Partial<StepAnswer> & {
  error?: DemoError;
  prepared?: string;
  company?: string;
  dollars?: number;
};
type Demo = Pick<ReturnType<typeof createDemoServer>, 'start' | 'prepare' | 'step' | 'open'>;
export const askDemo = async (demo: Demo, name: keyof Demo, body: unknown) => {
  const request = new Request(`https://cutin.example/api/demo/${name}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const res = await demo[name](request);
  return { ...((await res.json()) as Answer), status: res.status };
};

/** Everything a step needs, as the browser would send it. */
export const readyFor = async (demo: Demo, step: StepName, run?: string) =>
  Promise.all(NEEDS[step].map(async (part) => (await askDemo(demo, 'prepare', { run, part })).prepared));

/** One visitor, from the first button to the four results. */
export async function visit(demo: Demo, company = 'harbor-studio') {
  const ask = async (name: keyof Demo, body: object) => {
    const a = await askDemo(demo, name, body);
    if (a.error) throw new Error(`${name} ${JSON.stringify(body).slice(0, 40)}: ${a.error}`);
    return a;
  };
  let run = (await ask('start', { company })).run;
  const txs = [];
  let compared = 0;
  for (const step of ['seal', 'join', 'pay', 'claim'] as StepName[]) {
    const prepared = await readyFor(demo, step, run);
    const a = await ask('step', { run, step, prepared });
    run = a.run;
    txs.push(...(a.txs ?? []));
    compared = a.compared ?? compared;
  }
  const results: Partial<Record<Reader, number>> = {};
  for (const reader of ['ana', 'ben', 'client', 'firm'] as Reader[])
    results[reader] = (await ask('open', { run, reader })).dollars;
  return { run, txs, results, compared };
}
