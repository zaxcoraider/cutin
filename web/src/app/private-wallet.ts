// Private mode with the visitor's own wallet. It only signs one message. The private wallet that comes out of it sends
// everything through Nym, because a browser wallet would use its own connection and show the visitor's address.
import type { Hex } from 'viem';

import { markOf, privateKeyOf, privateWalletMessage } from '../../../shared/private-wallet.js';
import { AppError, isNotAllowed, walletProblem } from './chain.js';
import { load, save } from './store.js';
import { type Found, type Wallet, browserWallet, localWallet, mayUse, switchChain } from './wallet.js';

/** The key stays in this page's memory. After a refresh the visitor signs again. */
export async function privateWallet(found: Found, say: (text: string) => void): Promise<Wallet | undefined> {
  try {
    const own = await browserWallet(found, true);
    if (own?.kind !== 'browser') return undefined;
    const sign = () => own.client.signTypedData(privateWalletMessage(own.address));
    const known = `steady:${markOf(own.address)}`;
    const mark = load<Hex>(known);
    say(`Sign the message in ${found.name}. It sends nothing${mark ? '' : '. The first time, it asks twice'}.`);
    const first = await sign().catch(async (error: unknown) => {
      if (!isNotAllowed(error)) throw error;
      if (!(await mayUse(own, true))) throw new AppError('NOT_ALLOWED');
      await switchChain(own); // the permission is for our network, so the wallet has to be on it
      return sign();
    });
    const key = await privateKeyOf(own.address, first);
    if (!key) throw new AppError('UNSTEADY');
    const wallet = localWallet(key, 'Private wallet', { name: found.name, address: own.address });
    const now = markOf(own.address, wallet.address);
    if (!mark) {
      // A wallet that signs differently each time would lose its private wallet, so that is checked before any use.
      say(`Sign the same message once more in ${found.name}. This checks that you can always come back.`);
      if ((await privateKeyOf(own.address, await sign())) !== key) throw new AppError('UNSTEADY');
      save(known, now);
    } else if (mark !== now) throw new AppError('UNSTEADY');
    return wallet;
  } catch (error) {
    throw walletProblem(error);
  }
}
