// Encrypting and opening, both in this browser. The local simulator has its own version of the two.
import { type EIP1193RequestFn, type Hex, createClient, http } from 'viem';

import { type SealKind, sealable } from '../../../shared/sealable.js';
import { AppError, problemOf, pub, viaNym } from './chain.js';
import { CUTIN, RPCS, SIMULATED } from './config.js';
import { PRIVATE } from './private.js';
import type { Wallet } from './wallet.js';

export type Sealed = { handle: Hex; proof: Hex };
type Engine = {
  seal: (value: bigint, type: SealKind) => Promise<Sealed>;
  open: (handle: Hex, contract: Hex) => Promise<bigint>;
  /** Everything that is the same for every value: Zama's public keys, their check, and this visitor's reading key. */
  warm: () => Promise<unknown>;
};

/**
 * A connection for Zama's SDK in private mode: calls made together travel as one. `keep` is for Zama's key record on
 * Ethereum, which the SDK reads twice in a row; there the second time gets the first answer.
 */
function grouped(url: string, keep: boolean) {
  const ask = createClient({ transport: http(url, viaNym) }).request as EIP1193RequestFn;
  const kept = new Map<string, Promise<unknown>>();
  const request = (args: never): Promise<unknown> => {
    const key = JSON.stringify(args);
    const earlier = kept.get(key);
    if (earlier) return earlier;
    const answer: Promise<unknown> = ask(args);
    if (keep) {
      kept.set(key, answer);
      answer.catch(() => kept.delete(key));
    }
    return answer;
  };
  return { request };
}

async function realEngine(wallet: Wallet): Promise<Engine> {
  // Loaded only here, so the other pages stay small.
  const [{ ZamaSDK, MemoryStorage }, { bscTestnet: preset }, { createConfig }, { web }] = await Promise.all([
    import('@zama-fhe/sdk'),
    import('@zama-fhe/sdk/chains'),
    import('@zama-fhe/sdk/viem'),
    import('@zama-fhe/sdk/web'),
  ]);
  const keyChain = preset.keyVerification.chain;
  const zamaChain = PRIVATE
    ? {
        ...preset,
        network: grouped(RPCS[1], false) as never,
        keyVerification: { chain: { ...keyChain, network: grouped(keyChain.network, true) as never } },
      }
    : { ...preset, network: RPCS[1] };
  // The SDK prepares itself during the first encryption. Its own relayer can fetch and check the keys earlier.
  // `createRelayer` is not in the SDK's types, so this does nothing if a later version drops it.
  type Maker = { createRelayer?: (...args: unknown[]) => { fetchFheEncryptionKeyBytes: () => Promise<unknown> } };
  let relayer: ReturnType<NonNullable<Maker['createRelayer']>> | undefined;
  const transport = web({ batchRpcCalls: true, ...(PRIVATE ? { offloadEncrypt: false } : {}) });
  const make = (transport as Maker).createRelayer;
  const watched = make ? { ...transport, createRelayer: (...args: unknown[]) => (relayer = make(...args)) } : transport;
  const sdk = new ZamaSDK(
    createConfig({
      chains: [zamaChain],
      // The SDK bundles its own viem version; the clients are compatible at run time but not by type.
      publicClient: pub as never,
      walletClient: wallet.client as never,
      storage: new MemoryStorage(), // permission to read is forgotten when the page closes
      // The SDK's own encryption worker makes calls that private mode cannot catch, so there it stays in the page.
      relayers: { [zamaChain.id]: watched },
    }),
  );
  return {
    seal: async (value, type) => {
      const e = await sdk.encrypt({
        values: [sealable(value, type)],
        contractAddress: CUTIN,
        userAddress: wallet.address,
      });
      return { handle: e.encryptedValues[0], proof: e.inputProof };
    },
    open: async (handle, contract) => {
      const values = await sdk.decryption.decryptValues([{ encryptedValue: handle, contractAddress: contract }]);
      const value = values[handle];
      if (typeof value !== 'bigint' && typeof value !== 'boolean') throw new Error('Expected a number or yes/no');
      return BigInt(value);
    },
    warm: () => Promise.all([relayer?.fetchFheEncryptionKeyBytes(), sdk.permits.warmTransportKeyPair()]),
  };
}

function simulatedEngine(wallet: Wallet): Engine {
  const ask = async (name: string, body: object) => {
    const res = await fetch(`/api/sim/${name}`, { method: 'POST', body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`Simulator: ${String(res.status)}`);
    return (await res.json()) as Record<string, string>;
  };
  return {
    seal: async (value, type) =>
      (await ask('seal', { value: value.toString(), type, contract: CUTIN, user: wallet.address })) as Sealed,
    open: async (handle, contract) => BigInt((await ask('open', { handle, contract, user: wallet.address })).value),
    warm: () => Promise.resolve(),
  };
}

let kept: { address: Hex; engine: Promise<Engine> } | undefined;
export function engineOf(wallet: Wallet) {
  if (kept?.address !== wallet.address) {
    const engine = SIMULATED ? Promise.resolve(simulatedEngine(wallet)) : realEngine(wallet);
    const mine = { address: wallet.address, engine };
    kept = mine;
    engine.catch(() => {
      if (kept === mine) kept = undefined;
    });
  }
  return kept.engine;
}

/** Starts the slow first steps while the visitor is still reading or waiting. Problems show up later, when it counts. */
export function warm(wallet: Wallet) {
  void engineOf(wallet)
    .then((engine) => engine.warm())
    .catch(() => undefined);
}

const nameOf = (wallet: Wallet, value: bigint, type: SealKind) => `${wallet.address}:${type}:${String(value)}`;
/** The newest value that was encrypted before the visitor pressed the button. It is used once. */
let ahead: { name: string; work: Promise<Sealed> } | undefined;
/** What the visitor is sealing right now, so that it is not prepared a second time. */
let current: string | undefined;
export function sealAhead(wallet: Wallet, value: bigint, type: SealKind) {
  const name = nameOf(wallet, value, type);
  if (ahead?.name === name || current === name) return;
  const mine = { name, work: sealNow(wallet, value, type) };
  ahead = mine;
  mine.work.catch(() => {
    if (ahead === mine) ahead = undefined;
  });
}
export async function seal(wallet: Wallet, value: bigint, type: SealKind): Promise<Sealed> {
  const name = nameOf(wallet, value, type);
  current = name;
  try {
    if (ahead?.name === name) {
      const { work } = ahead;
      ahead = undefined;
      const ready = await work.catch(() => undefined);
      if (ready) return ready;
    }
    return await sealNow(wallet, value, type);
  } finally {
    current = undefined;
  }
}
async function sealNow(wallet: Wallet, value: bigint, type: SealKind) {
  try {
    return await (await engineOf(wallet)).seal(value, type);
  } catch {
    throw new AppError('UNSEALED');
  }
}

const PATIENCE = PRIVATE ? 240_000 : 90_000;
const opened = new Map<string, Promise<bigint>>();
/** An encrypted value never changes, so each is opened once. */
export function open(wallet: Wallet, handle: Hex, contract: Hex): Promise<bigint> {
  const key = `${wallet.address}:${handle}`;
  const earlier = opened.get(key);
  if (earlier) return earlier;
  const work = openNow(wallet, handle, contract);
  opened.set(key, work);
  work.catch(() => opened.delete(key));
  return work;
}
/** Opens an amount before the visitor asks. Only with a test wallet: a browser wallet would show a question. */
export function openAhead(wallet: Wallet, handle: Hex, contract: Hex) {
  if (wallet.kind === 'test') open(wallet, handle, contract).catch(() => undefined);
}
/** A new amount can take a while before Zama has computed it, so this asks again until it is ready. */
async function openNow(wallet: Wallet, handle: Hex, contract: Hex) {
  const start = Date.now();
  for (;;) {
    try {
      return await (await engineOf(wallet)).open(handle, contract);
    } catch (error) {
      if (problemOf(error).code === 'REJECTED' || /SigningRejected|rejected/i.test(String(error)))
        throw new AppError('REJECTED');
      if (Date.now() - start > PATIENCE) throw new AppError('UNREADABLE');
      await new Promise((r) => setTimeout(r, 2_000));
    }
  }
}
