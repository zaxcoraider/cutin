export type Info = readonly [owner: string, expiresAt: bigint, refunded: boolean];
export type OwnName = { id: bigint; expiresAt: bigint; refunded: boolean };

/**
 * All of a wallet's introductions that still have a deposit, however old they are, newest first. `active` is how many
 * there are, which the contract knows, so the search can stop when it has found them all. `known` are numbers that this
 * browser remembers: they are read first, and also shown when their deposit is already back.
 */
export async function ownNames(
  read: (ids: bigint[]) => Promise<Info[]>,
  address: string,
  count: bigint,
  active: bigint,
  known: bigint[],
  /** Newest ones that are always read, so that returned deposits are listed too. */
  recent = 200,
): Promise<OwnName[]> {
  const found = new Map<bigint, OwnName>();
  const take = async (ids: bigint[]) => {
    (await read(ids)).forEach(([owner, expiresAt, refunded], i) => {
      if (owner.toLowerCase() === address.toLowerCase()) found.set(ids[i], { id: ids[i], expiresAt, refunded });
    });
  };
  await take(known.filter((id) => id >= 0n && id < count));
  const withDeposit = () => BigInt([...found.values()].filter((n) => !n.refunded).length);
  for (let end = count; end > 0n && (count - end < BigInt(recent) || withDeposit() < active); end -= 20n)
    await take(Array.from({ length: Number(end < 20n ? end : 20n) }, (_, i) => end - 1n - BigInt(i)));
  return [...found.values()].sort((a, b) => Number(b.id - a.id));
}
