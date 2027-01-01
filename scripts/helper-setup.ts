// The wallet that gives new visitors test money (server/helper.ts).
//   PART=status npx hardhat run scripts/helper-setup.ts --network bscTestnet
//   PART=bnb BNB=0.05 ...     sends it that much more test BNB, and nothing else
//   PART=fund BNB=0.05 ...    tops it up to 0.05 test BNB and gives it test dollars for 50 clients
import { network } from 'hardhat';
import { type Hex, formatEther, http, createWalletClient, getAddress, parseAbi, parseEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet } from 'viem/chains';

import { HELPER } from '../hardhat.config.js';
import { GAS_GIFT } from '../server/helper.js';
import { RPCS } from '../server/live.js';
import { TEST_DOLLARS } from '../shared/help.js';
import { secret } from './secret.js';

const CUSDC = getAddress('0xbD875FBC6048461f703691793049Da082CeF9e78');
const USDC = getAddress('0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC');
const DOLLARS = BigInt(TEST_DOLLARS) * 50n * 1_000_000n; // $1,000,000: the most that one mint may make
const abi = parseAbi([
  'function mint(address to, uint256 amount)',
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address, address) view returns (uint256)',
  'function approve(address, uint256) returns (bool)',
]);

const { viem, networkName } = await network.create();
const pub = await viem.getPublicClient();
if (networkName !== 'bscTestnet' || (await pub.getChainId()) !== 97) throw new Error('Only for BSC testnet (97)');
const [deployer] = await viem.getWalletClients();
const helper = privateKeyToAccount(await secret(HELPER));
const bnb = (wei: bigint) => `${Number(formatEther(wei)).toFixed(5)} test BNB`;
const show = async () => {
  const [mine, its, dollars, allowed] = await Promise.all([
    pub.getBalance({ address: deployer.account.address }),
    pub.getBalance({ address: helper.address }),
    pub.readContract({ address: USDC, abi, functionName: 'balanceOf', args: [helper.address] }),
    pub.readContract({ address: USDC, abi, functionName: 'allowance', args: [helper.address, CUSDC] }),
  ]);
  console.log(`deployer  ${deployer.account.address}: ${bnb(mine)}`);
  console.log(`helper    ${helper.address}: ${bnb(its)}, enough for ${String(its / GAS_GIFT)} wallets`);
  console.log(`dollars   ${String(dollars / 1_000_000n)}, approved ${String(allowed / 1_000_000n)}`);
  return { its, dollars, allowed };
};
const done = async (what: string, hash: Hex) => {
  const { status } = await pub.waitForTransactionReceipt({ hash, timeout: 90_000 });
  if (status !== 'success') throw new Error(`${what} failed: ${hash}`);
  console.log(`  ${what} ${hash}`);
};

const { its, dollars, allowed } = await show();
if (process.env.PART === 'bnb') {
  const more = parseEther(process.env.BNB ?? '0');
  if (its + more > parseEther('0.1')) throw new Error('Too much for a wallet whose key is on a server');
  await done('sent BNB', await deployer.sendTransaction({ to: helper.address, value: more }));
  await show();
}
if (process.env.PART === 'fund') {
  const wanted = parseEther(process.env.BNB ?? '0');
  if (wanted > parseEther('0.1')) throw new Error('Too much for a wallet whose key is on a server');
  if (its < wanted) await done('sent BNB', await deployer.sendTransaction({ to: helper.address, value: wanted - its }));
  if (dollars < DOLLARS)
    await done(
      'minted',
      await deployer.writeContract({ address: USDC, abi, functionName: 'mint', args: [helper.address, DOLLARS] }),
    );
  if (allowed < DOLLARS) {
    const wallet = createWalletClient({ account: helper, chain: bscTestnet, transport: http(RPCS[0]) });
    await done(
      'approved',
      await wallet.writeContract({ address: USDC, abi, functionName: 'approve', args: [CUSDC, DOLLARS * 100n] }),
    );
  }
  await show();
}
