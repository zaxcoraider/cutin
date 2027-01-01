import { pad, toHex } from 'viem';

export type SealKind = 'euint64' | 'euint128' | 'eaddress';
/** What Zama's SDK wants to encrypt. Our own code handles an address as a number, like everything else it seals. */
export const sealable = (value: bigint, type: SealKind) =>
  type === 'eaddress' ? { type, value: pad(toHex(value), { size: 20 }) } : { type, value };
