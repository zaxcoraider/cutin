// Connects the live demo to BNB Smart Chain testnet (chain 97) and Zama.
import { type Hex, type LocalAccount, createPublicClient, http, isAddress, isHex, size } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet } from 'viem/chains';

import { type DemoConfig, createDemoServer } from './demo.js';
import { kitWallets } from './demo-kits.js';
import { RPCS, connect, zama } from './live.js';
import { sealable } from '../shared/sealable.js';

const MAX_READERS = 200; // 50 visitors

/** Reads the settings. Error messages name the setting, never its value. */
export function demoConfig(env: NodeJS.ProcessEnv = process.env): DemoConfig & { stop: () => void } {
  const key = (name: string) => {
    const value = env[name];
    if (!isHex(value) || size(value) !== 32) throw new Error(`${name} is missing or not valid`);
    return value;
  };
  const contract = env.DEMO_ADDRESS;
  if (!contract || !isAddress(contract)) throw new Error('DEMO_ADDRESS is missing or not valid');
  const runsPerDay = Number(env.DEMO_RUNS_PER_DAY ?? 60);
  if (!Number.isInteger(runsPerDay) || runsPerDay < 0) throw new Error('DEMO_RUNS_PER_DAY is not valid');
  const seed = Buffer.from(key('DEMO_SEED').slice(2), 'hex');

  const client = connect();
  const sdk = zama(client);
  // Setting up a reader takes seconds, and a result is asked for again until it is ready. So each reader is set up once.
  const readers = new Map<Hex, ReturnType<typeof zama>>();
  const sdkOf = (reader: LocalAccount) => {
    const known = readers.get(reader.address);
    const readerSdk = known ?? zama(client, reader);
    readers.delete(reader.address);
    readers.set(reader.address, readerSdk); // the most recently used is last
    if (readers.size > MAX_READERS) {
      const [oldest, old] = [...readers][0];
      readers.delete(oldest);
      old.terminate();
    }
    return readerSdk;
  };
  // Every address gets the transaction, so one that drops it does not matter. It is the same one each time.
  const doors = RPCS.map((url) => createPublicClient({ chain: bscTestnet, transport: http(url, { retryCount: 0 }) }));
  return {
    chainId: bscTestnet.id,
    contract,
    seed,
    wallets: kitWallets(seed),
    signer: privateKeyToAccount(key('DEMO_SIGNER_KEY')),
    firm: privateKeyToAccount(key('DEMO_FIRM_KEY')),
    runsPerDay,
    client,
    broadcast: (serializedTransaction) =>
      Promise.any(doors.map((door) => door.sendRawTransaction({ serializedTransaction }))),
    seal: async (value, type, userAddress) => {
      const sealed = await sdk.encrypt({ values: [sealable(value, type)], contractAddress: contract, userAddress });
      return { handle: sealed.encryptedValues[0], proof: sealed.inputProof };
    },
    open: async (handles: Hex[], reader) => {
      const values = await sdkOf(reader).decryption.decryptValues(
        handles.map((encryptedValue) => ({ encryptedValue, contractAddress: contract })),
      );
      return handles.map((handle) => {
        const value = values[handle];
        if (typeof value !== 'bigint') throw new Error('Expected a number');
        return value;
      });
    },
    stop: () => {
      for (const one of [sdk, ...readers.values()]) one.terminate();
    },
  };
}

let server: ReturnType<typeof createDemoServer> | undefined;
/** One server per running copy, made on the first request. */
export const demoServer = () => (server ??= createDemoServer(demoConfig()));

/** Without its settings the live demo is off, and the website offers the recording. */
export const answer = (name: 'start' | 'prepare' | 'step' | 'open') => async (request: Request) => {
  try {
    return await demoServer()[name](request);
  } catch (error) {
    console.error(`demo: ${error instanceof Error ? error.message : 'could not start'}`);
    return Response.json({ error: 'NETWORK' }, { status: 503, headers: { 'cache-control': 'no-store' } });
  }
};
