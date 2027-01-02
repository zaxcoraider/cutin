// The private wallet that belongs to a visitor's own wallet. Signing one fixed message gives its key, so the same wallet
// always gives the same private wallet, and there is nothing to back up. The message must never change: another text
// would give another wallet, and the money in the old one would seem to be gone.
import { type Hex, concat, getAddress, keccak256, recoverTypedDataAddress, size, slice, toHex } from 'viem';

export const privateWalletMessage = (owner: Hex) =>
  ({
    domain: { name: 'CutIn', version: '1' },
    types: {
      PrivateWallet: [
        { name: 'purpose', type: 'string' },
        { name: 'warning', type: 'string' },
        { name: 'wallet', type: 'address' },
      ],
    },
    primaryType: 'PrivateWallet',
    message: {
      purpose: 'Open my private CutIn wallet. This sends nothing and costs nothing.',
      warning:
        'Only sign this on the CutIn website. Anyone who gets this signature can take what is in the private wallet.',
      wallet: getAddress(owner),
    },
  }) as const;

/** The private wallet's key, or undefined for a signature that is not the plain kind of this very wallet. */
export async function privateKeyOf(owner: Hex, signature: Hex): Promise<Hex | undefined> {
  if (size(signature) !== 65) return undefined; // wallets that are contracts sign in other ways, which can change
  const signer = await recoverTypedDataAddress({ ...privateWalletMessage(owner), signature }).catch(() => undefined);
  if (signer?.toLowerCase() !== owner.toLowerCase()) return undefined;
  // Without the last byte, which some wallets write as 0 or 1 and others as 27 or 28.
  return keccak256(concat([toHex('CutIn private wallet 1'), slice(signature, 0, 64)]));
}

/** Lets this browser notice a changed private wallet, without writing down which wallets belong together. */
export const markOf = (...addresses: Hex[]) =>
  slice(keccak256(concat(addresses.map((a) => a.toLowerCase() as Hex))), 0, 8);
