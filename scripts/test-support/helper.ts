// The helper wallet on the local simulator: used by the tests and by scripts/app-local.ts.
import { privateKeyToAccount } from 'viem/accounts';

import type { HelperConfig } from '../../server/helper.js';
import type { setup } from './cutin.js';

/** Hardhat's public test key number 11. Worth nothing anywhere. */
const HELPER_KEY = '0x701b615bbdfb9de65240bc28bd21bbc0d996645a3dd57e7b12bc2bdf6f192c82';

export async function setupHelper(s: Awaited<ReturnType<typeof setup>>, dollars: bigint): Promise<HelperConfig> {
  const helper = privateKeyToAccount(HELPER_KEY);
  const i = s.wallets.findIndex((w) => w.account.address.toLowerCase() === helper.address.toLowerCase());
  if (i < 0) throw new Error('Not a Hardhat test wallet');
  await s.usdc.write.mint([helper.address, dollars]);
  await s.usdc.write.approve([s.token.address, dollars], s.as(i));
  return {
    chainId: await s.pub.getChainId(),
    helper,
    token: s.token.address,
    client: s.pub,
    maxGasPrice: 10n ** 11n,
    limiter: () => true,
  };
}
