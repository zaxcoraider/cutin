// A kit is the three wallets of one demo run: Ana, Ben and the client. A client wallet can join only once, so every
// run uses a new kit. All keys come from one seed. They hold test money only.
import { type Hex, type PublicClient, parseAbi } from 'viem';
import { HDKey, hdKeyToAccount } from 'viem/accounts';

export const ROLES = ['ana', 'ben', 'client'] as const;
export type Role = (typeof ROLES)[number];

/** Test BNB for one run, in wei. It covers the most expensive run at the highest price in demo.ts. */
export const FUNDING: Record<Role, bigint> = {
  ana: 1_100_000_000_000_000n, // 0.0011: the deposit of 0.001, which comes back, and the fees
  ben: 1_100_000_000_000_000n,
  client: 2_600_000_000_000_000n, // 0.0026
};

export function kitWallets(seed: Buffer) {
  const root = HDKey.fromMasterSeed(seed);
  return (kit: number, role: Role) => hdKeyToAccount(root, { accountIndex: ROLES.indexOf(role), addressIndex: kit });
}
export type KitWallets = ReturnType<typeof kitWallets>;

/** Kits are prepared in order, and the client's one-time approval comes last, as its first transaction. */
export const CLIENT_START_NONCE = 1;
const abi = parseAbi([
  'function token() view returns (address)',
  'function isOperator(address holder, address spender) view returns (bool)',
]);
/** Ready means: the client lets THIS contract move its money. An approval for an older contract does not count. */
export async function readyCheck(client: PublicClient, wallets: KitWallets, contract: Hex) {
  const token = await client.readContract({ address: contract, abi, functionName: 'token' });
  return (kit: number) =>
    client.readContract({
      address: token,
      abi,
      functionName: 'isOperator',
      args: [wallets(kit, 'client').address, contract],
    });
}
/** A kit is free while none of its wallets did anything for a run. Ana's first transaction takes it. */
export const isFree = async (client: PublicClient, wallets: KitWallets, kit: number) => {
  const used = await Promise.all(
    ROLES.map((role) => client.getTransactionCount({ address: wallets(kit, role).address })),
  );
  return used[0] === 0 && used[1] === 0 && used[2] === CLIENT_START_NONCE;
};

/** How many kits were ever prepared: doubles until it finds one that is not ready, then narrows down. */
export async function countKits(client: PublicClient, wallets: KitWallets, contract: Hex) {
  const isReady = await readyCheck(client, wallets, contract);
  let high = 1;
  while (await isReady(high - 1)) high *= 2;
  let low = high >> 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (await isReady(middle)) low = middle + 1;
    else high = middle;
  }
  return low;
}
