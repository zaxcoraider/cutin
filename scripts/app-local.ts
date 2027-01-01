// The three wallet pages on the local FHEVM simulator: free, no real network, no real keys.
//   npx hardhat run scripts/app-local.ts
// It prints the settings for the website build.
import { createServer } from 'node:http';
import { type Hex, pad, parseAbi, parseEther, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

import { createHelper } from '../server/helper.js';
import { createIdentityServer } from '../server/identity.js';
import { createPayouts } from '../server/payouts.js';
import { USD, setup } from '../test-support/cutin.js';
import { setupHelper } from '../test-support/helper.js';

/** Hardhat's public test key number 7. Worth nothing anywhere. */
const SIGNER_KEY = '0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356';
const s = await setup({ deposit: parseEther('0.001'), maxActive: 10n });
const { pub, cutIn, token, fhevm } = s;
const clock = { ahead: Number(await s.now()) - Math.floor(Date.now() / 1000) };
const chainId = await pub.getChainId();
const acl = (await fhevm.getCoprocessorConfig(cutIn.address)).ACLAddress;

const seal = async (value: bigint, type: string, userAddress: Hex, contractAddress: Hex) => {
  const input = { value, contractAddress, userAddress };
  if (type === 'eaddress') {
    const e = await fhevm.helpers.encryptAddress({ ...input, value: pad(toHex(value), { size: 20 }) });
    return { handle: e.externalEaddress, proof: e.inputProof };
  }
  if (type === 'euint64') {
    const e = await fhevm.helpers.encryptUint64(input);
    return { handle: e.externalEuint64, proof: e.inputProof };
  }
  const e = await fhevm.helpers.encryptUint128(input);
  return { handle: e.externalEuint128, proof: e.inputProof };
};

const identity = createIdentityServer({
  chainId,
  contract: cutIn.address,
  signer: privateKeyToAccount(SIGNER_KEY),
  tagSecret: Buffer.alloc(32, 7),
  now: () => Math.floor(Date.now() / 1000) + clock.ahead,
  readChain: async (companyTag, wallet) => ({
    identitySigner: await cutIn.read.identitySigner(),
    companyJoined: await cutIn.read.companyTagUsed([companyTag]),
    walletJoined: await cutIn.read.clientOf([wallet]).then(
      () => true,
      () => false,
    ),
  }),
  seal: async (id, wallet) => {
    const e = await seal(id, 'euint128', wallet, cutIn.address);
    return { encryptedId: e.handle, proof: e.proof };
  },
});
const payer = privateKeyToAccount(generatePrivateKey());
await s.networkHelpers.setBalance(payer.address, parseEther('10'));
const payouts = createPayouts({
  chainId,
  contract: cutIn.address,
  payer,
  client: {
    ...pub,
    getGasPrice: () => Promise.resolve(100_000_000n),
    sendRawTransaction: async (tx: Parameters<typeof pub.sendRawTransaction>[0]) => {
      await s.networkHelpers.setNextBlockBaseFeePerGas(50_000_000n);
      return pub.sendRawTransaction(tx);
    },
  },
  maxGasPrice: 10n ** 11n,
  patience: { confirm: 10_000, pause: 100 },
});
const help = createHelper(await setupHelper(s, 1_000_000n * USD));

// The real network needs about a second to confirm. The simulator is instant, so its receipts come later too.
const sentAt = new Map<unknown, number>();
const CONFIRM = 1_500;
type Rpc = { id: number; method: string; params?: unknown[] };
const rpc = async ({ id, method, params }: Rpc) => {
  if (method === 'eth_getTransactionReceipt' && Date.now() - (sentAt.get(params?.[0]) ?? 0) < CONFIRM)
    return { jsonrpc: '2.0', id, result: null };
  if (method === 'eth_gasPrice') return { jsonrpc: '2.0', id, result: '0x5f5e100' }; // 0.1 gwei, as on the real network
  try {
    if (method === 'eth_sendRawTransaction') await s.networkHelpers.setNextBlockBaseFeePerGas(50_000_000n);
    const result = await (pub.request as (r: unknown) => Promise<unknown>)({ method, params });
    if (method === 'eth_sendRawTransaction') sentAt.set(result, Date.now());
    return { jsonrpc: '2.0', id, result };
  } catch (error) {
    let e = error as { message?: string; data?: unknown; cause?: unknown };
    while (e.data === undefined && e.cause) e = e.cause;
    return { jsonrpc: '2.0', id, error: { code: 3, message: e.message ?? 'failed', data: e.data } };
  }
};

const answers: Record<string, (body: string, request: Request) => Promise<Response>> = {
  '/api/sim/rpc': async (body) => {
    const one = JSON.parse(body) as Rpc | Rpc[];
    return Response.json(Array.isArray(one) ? await Promise.all(one.map(rpc)) : await rpc(one));
  },
  '/api/sim/seal': async (body) => {
    const { value, type, contract, user } = JSON.parse(body) as Record<string, string>;
    return Response.json(await seal(BigInt(value), type, user as Hex, contract as Hex));
  },
  // The simulator can only sign as Hardhat's own wallets, so this asks the access list itself before looking.
  '/api/sim/open': async (body) => {
    const { handle, contract, user } = JSON.parse(body) as Record<string, Hex>;
    const allowed = await Promise.all(
      [user, contract].map((account) =>
        pub.readContract({
          address: acl,
          abi: parseAbi(['function persistAllowed(bytes32,address) view returns (bool)']),
          functionName: 'persistAllowed',
          args: [handle, account],
        }),
      ),
    );
    if (allowed.includes(false)) return new Response(null, { status: 403 });
    // The type is in the handle's 31st byte: 0 is yes or no, 5 is a 64-bit number.
    const isYesNo = handle.slice(62, 64) === '00';
    const value = isYesNo
      ? Number(await fhevm.cleartextDb.readBool({ ebool: handle }))
      : await fhevm.cleartextDb.readUint64({ euint64: handle });
    return Response.json({ value: String(value) });
  },
  '/api/sim/later': async (body) => {
    await s.networkHelpers.time.increase(Number(body)); // to test expiry
    return Response.json({});
  },
  '/api/identity/start': (_, request) => identity.start(request),
  '/api/identity/confirm': (_, request) => identity.confirm(request),
  '/api/wallet/help': (_, request) => help(request),
  '/api/payouts': (_, request) => payouts(request),
};

createServer((req, res) => {
  void (async () => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString();
    const answer = answers[req.url ?? ''] as (typeof answers)[string] | undefined;
    if (!answer) return res.writeHead(404).end();
    const request = new Request(`http://localhost${req.url ?? ''}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: body || '{}',
    });
    try {
      const a = await answer(body, request);
      res.writeHead(a.status, { 'content-type': 'application/json' }).end(await a.text());
    } catch (error) {
      console.error(req.url, error instanceof Error ? error.message.slice(0, 200) : error);
      res.writeHead(500).end();
    }
  })();
}).listen(Number(process.env.API_PORT ?? 8788), '127.0.0.1', () => {
  console.log(`VITE_SIMULATOR=1 VITE_CUTIN=${cutIn.address} VITE_TOKEN=${token.address}`);
});
await new Promise(() => undefined);
