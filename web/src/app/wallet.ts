// The visitor's wallet: their own browser wallet, or a test wallet made and kept in this browser.
import { type EIP1193Provider, type Hex, createWalletClient, custom, http, isHex, numberToHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

import { RPCS, chain, explorer } from './config.js';
import { PRIVATE } from './private.js';
import { load, save } from './store.js';

export type Role = 'introducer' | 'client' | 'firm';
export type Wallet = {
  kind: 'browser' | 'test';
  name: string;
  address: Hex;
  client: ReturnType<typeof testClient> | ReturnType<typeof browserClient>;
  /** The visitor's own wallet, whose signature made this one. Only in private mode. */
  from?: { name: string; address: Hex };
};

const testClient = (key: Hex) =>
  createWalletClient({ account: privateKeyToAccount(key), chain, transport: http(RPCS[0]) });
const browserClient = (provider: EIP1193Provider, address: Hex) =>
  createWalletClient({ account: address, chain, transport: custom(provider, { retryCount: 0 }) });

/** A wallet whose key is in this page. Kind 'test' stands for all of them: nothing asks the visitor before sending. */
export const localWallet = (key: Hex, name: string, from?: Wallet['from']): Wallet => {
  const client = testClient(key);
  return { kind: 'test', name, address: client.account.address, client, from };
};

/** Private mode has its own wallets: the others were already seen together with the visitor's internet address. */
export const slot = (role: Role) => (PRIVATE ? `${role}:private` : role);
/** One test wallet per page, so one person can play the introducer and the client in two tabs. */
export function testWallet(role: Role, make: boolean): Wallet | undefined {
  let key = load<Hex>(`test-key:${slot(role)}`);
  if (!isHex(key)) {
    if (!make) return undefined;
    key = generatePrivateKey();
    if (!save(`test-key:${slot(role)}`, key)) return undefined; // a wallet that would be lost is worse than none
  }
  return localWallet(key, 'Test wallet');
}

export type Found = { id: string; name: string; provider: EIP1193Provider };
type Announcement = CustomEvent<{ info: { rdns: string; name: string }; provider: EIP1193Provider }>;

/** Browser wallets announce themselves (EIP-6963). Older ones only set window.ethereum. */
export function findWallets(onChange: (found: Found[]) => void) {
  const found = new Map<string, Found>();
  const add = (event: Event) => {
    const { info, provider } = (event as Announcement).detail;
    found.set(info.rdns, { id: info.rdns, name: info.name, provider });
    onChange([...found.values()]);
  };
  addEventListener('eip6963:announceProvider', add);
  dispatchEvent(new Event('eip6963:requestProvider'));
  const timer = setTimeout(() => {
    const old = (window as { ethereum?: EIP1193Provider }).ethereum;
    if (!found.size && old) onChange([{ id: 'window.ethereum', name: 'Browser wallet', provider: old }]);
  }, 400);
  return () => {
    clearTimeout(timer);
    removeEventListener('eip6963:announceProvider', add);
  };
}

/** `ask`: show the wallet's own question. Without it, only a wallet that already said yes is used. */
export async function browserWallet({ provider, name }: Found, ask: boolean): Promise<Wallet | undefined> {
  const accounts = await provider.request({ method: ask ? 'eth_requestAccounts' : 'eth_accounts' });
  if (!accounts.length) return undefined;
  const client = browserClient(provider, accounts[0]);
  return { kind: 'browser', name, address: client.account.address, client };
}

/** Asks the wallet to let this page use an account on our network. MetaMask gives that for each network separately. */
async function askAgain({ client }: Wallet) {
  const account = { eth_accounts: {} };
  const network = { caveats: [{ type: 'restrictNetworkSwitching', value: [numberToHex(chain.id)] }] };
  const both = { ...account, 'endowment:permitted-chains': network };
  try {
    await client.request({ method: 'wallet_requestPermissions', params: [both] });
  } catch (error) {
    if (/\b4001\b|rejected|denied/i.test(String(error))) throw error;
    await client.request({ method: 'wallet_requestPermissions', params: [account] }); // a wallet without the network part
  }
}

/** Whether the visitor's wallet lets this page use its account. It asks when that was lost, and with `again` always. */
export async function mayUse(wallet: Wallet, again = false): Promise<boolean> {
  if (wallet.kind === 'test') return true;
  const { address, client } = wallet;
  const has = (accounts: readonly Hex[]) => accounts.some((a) => a.toLowerCase() === address.toLowerCase());
  if (again) await askAgain(wallet);
  else if (has(await client.request({ method: 'eth_accounts' }))) return true;
  return has(await client.request({ method: 'eth_requestAccounts' }));
}

export const chainOf = async (wallet: Wallet) => (wallet.kind === 'test' ? chain.id : wallet.client.getChainId());

export async function switchChain({ client }: Wallet) {
  try {
    await client.switchChain({ id: chain.id });
  } catch (error) {
    const { code } = (error as { cause?: { code?: number } }).cause ?? (error as { code?: number });
    const isUnknown = code === 4902 || /unrecognized chain|4902/i.test(String(error));
    if (!isUnknown) throw error;
    await client.request({
      method: 'wallet_addEthereumChain',
      params: [
        {
          chainId: numberToHex(chain.id),
          chainName: chain.name,
          nativeCurrency: chain.nativeCurrency,
          rpcUrls: RPCS,
          blockExplorerUrls: [explorer('address', '').replace('/address/', '')],
        },
      ],
    });
  }
}
