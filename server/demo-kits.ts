// A kit is the three wallets of one demo run: Ana, Ben and the client. A client wallet can join only once, so every
// run uses a new kit. All keys come from one seed. They hold test money only.
import type { PublicClient } from 'viem';
import { HDKey, hdKeyToAccount } from 'viem/accounts';

export const ROLES = ['ana', 'ben', 'client'] as const;
export type Role = (typeof ROLES)[number];

/** Test BNB for one run, in wei. The client's part covers the most expensive run at the highest price in demo.ts. */
export const FUNDING: Record<Role, bigint> = {
  ana: 100_000_000_000_000n, // 0.0001
  ben: 100_000_000_000_000n,
  client: 2_000_000_000_000_000n, // 0.002
};

export function kitWallets(seed: Buffer) {
  const root = HDKey.fromMasterSeed(seed);
  return (kit: number, role: Role) => hdKeyToAccount(root, { accountIndex: ROLES.indexOf(role), addressIndex: kit });
}
export type KitWallets = ReturnType<typeof kitWallets>;

/** Kits are prepared in order, and the client's one-time approval comes last. So its nonce shows if a kit is ready. */
export const CLIENT_START_NONCE = 1;
export const isReady = async (client: PublicClient, wallets: KitWallets, kit: number) =>
  (await client.getTransactionCount({ address: wallets(kit, 'client').address })) >= CLIENT_START_NONCE;
/** Ana's first transaction takes a kit. */
export const isFree = async (client: PublicClient, wallets: KitWallets, kit: number) =>
  (await client.getTransactionCount({ address: wallets(kit, 'ana').address })) === 0;

/** How many kits were ever prepared: doubles until it finds one that is not ready, then narrows down. */
export async function countKits(client: PublicClient, wallets: KitWallets) {
  let high = 1;
  while (await isReady(client, wallets, high - 1)) high *= 2;
  let low = high >> 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (await isReady(client, wallets, middle)) low = middle + 1;
    else high = middle;
  }
  return low;
}
