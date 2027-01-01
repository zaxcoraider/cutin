// Encrypting and opening, both in this browser. The local simulator has its own version of the two.
import type { Hex } from 'viem';

import { AppError, problemOf, pub } from './chain.js';
import { CUTIN, RPCS, SIMULATED } from './config.js';
import { PRIVATE } from './private.js';
import type { Wallet } from './wallet.js';

export type Sealed = { handle: Hex; proof: Hex };
type Engine = {
  seal: (value: bigint, type: 'euint64' | 'euint128') => Promise<Sealed>;
  open: (handle: Hex, contract: Hex) => Promise<bigint>;
};

async function realEngine(wallet: Wallet): Promise<Engine> {
  // Loaded only here, so the other pages stay small.
  const [{ ZamaSDK, MemoryStorage }, { bscTestnet: preset }, { createConfig }, { web }] = await Promise.all([
    import('@zama-fhe/sdk'),
    import('@zama-fhe/sdk/chains'),
    import('@zama-fhe/sdk/viem'),
    import('@zama-fhe/sdk/web'),
  ]);
  const zamaChain = { ...preset, network: RPCS[1] };
  const sdk = new ZamaSDK(
    createConfig({
      chains: [zamaChain],
      // The SDK bundles its own viem version; the clients are compatible at run time but not by type.
      publicClient: pub as never,
      walletClient: wallet.client as never,
      storage: new MemoryStorage(), // permission to read is forgotten when the page closes
      // The SDK's own encryption worker makes calls that private mode cannot catch, so there it stays in the page.
      relayers: { [zamaChain.id]: web(PRIVATE ? { offloadEncrypt: false } : {}) },
    }),
  );
  return {
    seal: async (value, type) => {
      const e = await sdk.encrypt({
        values: [{ value, type }],
        contractAddress: CUTIN,
        userAddress: wallet.address,
      });
      return { handle: e.encryptedValues[0], proof: e.inputProof };
    },
    open: async (handle, contract) => {
      const values = await sdk.decryption.decryptValues([{ encryptedValue: handle, contractAddress: contract }]);
      const value = values[handle];
      if (typeof value !== 'bigint') throw new Error('Expected a number');
      return value;
    },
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

export async function seal(wallet: Wallet, value: bigint, type: 'euint64' | 'euint128') {
  try {
    return await (await engineOf(wallet)).seal(value, type);
  } catch {
    throw new AppError('UNSEALED');
  }
}

const PATIENCE = PRIVATE ? 240_000 : 90_000;
/** A new amount can take a while before Zama has computed it, so this asks again until it is ready. */
export async function open(wallet: Wallet, handle: Hex, contract: Hex) {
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
