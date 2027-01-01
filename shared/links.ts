// The two private links. What they carry stays after the # sign, which browsers never send to a server.
import { type Hex, getAddress, isAddress } from 'viem';

/** Ana's link for her client: who introduced them. */
export const clientLink = (origin: string, introducer: Hex) => `${origin}/client#from=${getAddress(introducer)}`;
/** The client's link back to Ana: which sign-up she can check. */
export const introducerLink = (origin: string, client: bigint) => `${origin}/introduce#client=${String(client)}`;

/** The wallet in a link. Undefined when there is none, null when the link is damaged. */
export function introducerIn(hash: string): Hex | null | undefined {
  const text = /^#from=(.*)$/.exec(hash)?.[1];
  if (text === undefined) return undefined;
  // A mistyped letter breaks the address's own checksum, so a damaged link cannot pay a wrong wallet.
  return isAddress(text) && BigInt(text) !== 0n ? getAddress(text) : null;
}
export function clientIn(hash: string): bigint | undefined {
  const text = /^#client=(\d{1,9})$/.exec(hash)?.[1];
  return text === undefined ? undefined : BigInt(text);
}
