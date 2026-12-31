// Connects the helper to BNB Smart Chain testnet (chain 97).
import { getAddress, isHex, size } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet } from 'viem/chains';

import { createHelper } from './helper.js';
import { connect } from './live.js';

const CUSDC = getAddress('0xbD875FBC6048461f703691793049Da082CeF9e78');

let helper: ReturnType<typeof createHelper> | undefined;
/** Error messages name the setting, never its value. */
export function liveHelper() {
  if (helper) return helper;
  const key = process.env.HELPER_KEY;
  if (!isHex(key) || size(key) !== 32) throw new Error('HELPER_KEY is missing or not valid');
  helper = createHelper({
    chainId: bscTestnet.id,
    helper: privateKeyToAccount(key),
    token: CUSDC,
    client: connect(),
    maxGasPrice: 200_000_000n, // 0.2 gwei; usually 0.1
  });
  return helper;
}
