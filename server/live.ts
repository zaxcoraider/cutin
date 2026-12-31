// Connects the identity server to BNB Smart Chain testnet (chain 97) and Zama.
import { MemoryStorage, ZamaSDK, createConfig } from '@zama-fhe/sdk';
import { bscTestnet as zamaBscTestnet } from '@zama-fhe/sdk/chains';
import { node } from '@zama-fhe/sdk/node';
import { ViemProvider, createConfig as createViemConfig } from '@zama-fhe/sdk/viem';
import {
  type Hex,
  type LocalAccount,
  type PublicClient,
  createPublicClient,
  createWalletClient,
  fallback,
  http,
  isAddress,
  isHex,
  parseAbi,
  size,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet } from 'viem/chains';

import { type IdentityConfig, createIdentityServer } from './identity.js';

export const RPCS = [
  'https://bsc-testnet-dataseed.bnbchain.org',
  'https://bsc-testnet.bnbchain.org',
  'https://bsc-prebsc-dataseed.bnbchain.org',
];
const abi = parseAbi([
  'function identitySigner() view returns (address)',
  'function companyTagUsed(bytes32) view returns (bool)',
  'function clientOf(address) view returns (uint256)',
  'error UnknownClient()',
]);

/** Reads try the next address when one fails. */
export const connect = () =>
  createPublicClient({ chain: bscTestnet, transport: fallback(RPCS.map((url) => http(url))) });

/** Without an account the SDK can only encrypt. That needs no wallet, so it never gets a key it does not need. */
export function zama(client: PublicClient, account?: LocalAccount) {
  // The SDK bundles its own viem version; the clients are compatible at run time but not by type.
  const shared = {
    storage: new MemoryStorage(),
    relayers: { [zamaBscTestnet.id]: node() },
  };
  if (!account)
    return new ZamaSDK(
      createConfig({
        chains: [zamaBscTestnet],
        provider: new ViemProvider({ publicClient: client as never }),
        ...shared,
      }),
    );
  const wallet = createWalletClient({ account, chain: bscTestnet, transport: http(RPCS[0]) });
  return new ZamaSDK(
    createViemConfig({
      chains: [zamaBscTestnet],
      publicClient: client as never,
      walletClient: wallet as never,
      ...shared,
    }),
  );
}

export type Secrets = { signerKey: Hex; tagSecret: Hex; contract: Hex };

/** Reads the settings. Error messages name the setting, never its value. */
export function secretsFromEnvironment(env: NodeJS.ProcessEnv = process.env): Secrets {
  const { IDENTITY_SIGNER_KEY: signerKey, TAG_SECRET: tagSecret, CUTIN_ADDRESS: contract } = env;
  if (!isHex(signerKey) || size(signerKey) !== 32) throw new Error('IDENTITY_SIGNER_KEY is missing or not valid');
  if (!isHex(tagSecret) || size(tagSecret) !== 32) throw new Error('TAG_SECRET is missing or not valid');
  if (signerKey.toLowerCase() === tagSecret.toLowerCase()) throw new Error('The two secrets must be different');
  if (!contract || !isAddress(contract)) throw new Error('CUTIN_ADDRESS is missing or not valid');
  return { signerKey, tagSecret, contract };
}

export function liveConfig({ signerKey, tagSecret, contract }: Secrets): IdentityConfig & { stop: () => void } {
  const client = connect();
  const sdk = zama(client);
  return {
    chainId: bscTestnet.id,
    contract,
    signer: privateKeyToAccount(signerKey),
    tagSecret: Buffer.from(tagSecret.slice(2), 'hex'),
    readChain: async (companyTag, wallet) => {
      const read = { address: contract, abi } as const;
      const [chainId, identitySigner, companyJoined, walletJoined] = await Promise.all([
        client.getChainId(),
        client.readContract({ ...read, functionName: 'identitySigner' }),
        client.readContract({ ...read, functionName: 'companyTagUsed', args: [companyTag] }),
        client.readContract({ ...read, functionName: 'clientOf', args: [wallet] }).then(
          () => true,
          (error: unknown) => {
            if (String(error).includes('UnknownClient')) return false;
            throw error;
          },
        ),
      ]);
      if (chainId !== bscTestnet.id) throw new Error('Wrong chain');
      return { identitySigner, companyJoined, walletJoined };
    },
    seal: async (id, wallet) => {
      const sealed = await sdk.encrypt({
        values: [{ value: id, type: 'euint128' }],
        contractAddress: contract,
        userAddress: wallet,
      });
      return { encryptedId: sealed.encryptedValues[0], proof: sealed.inputProof };
    },
    stop: () => {
      sdk.terminate();
    },
  };
}

let server: ReturnType<typeof createIdentityServer> | undefined;
/** One server per running copy, made on the first request. */
export const identityServer = () => (server ??= createIdentityServer(liveConfig(secretsFromEnvironment())));
