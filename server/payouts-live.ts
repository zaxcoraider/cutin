// Connects the payouts to BNB Smart Chain testnet (chain 97).
import { isAddress, isHex, size } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet } from 'viem/chains';

import { connect } from './live.js';
import { createPayouts } from './payouts.js';

let payouts: ReturnType<typeof createPayouts> | undefined;
/** Error messages name the setting, never its value. */
export function livePayouts() {
  if (payouts) return payouts;
  const { PAYOUT_KEY: key, CUTIN_ADDRESS: contract } = process.env;
  if (!isHex(key) || size(key) !== 32) throw new Error('PAYOUT_KEY is missing or not valid');
  if (!contract || !isAddress(contract)) throw new Error('CUTIN_ADDRESS is missing or not valid');
  payouts = createPayouts({
    chainId: bscTestnet.id,
    contract,
    payer: privateKeyToAccount(key),
    client: connect(),
    maxGasPrice: 200_000_000n, // 0.2 gwei; usually 0.1
  });
  return payouts;
}
