// Which network and contract the three pages use. A local build (VITE_SIMULATOR=1) talks to scripts/app-local.ts.
import { type Hex, defineChain, getAddress, parseAbi } from 'viem';
import { bscTestnet } from 'viem/chains';

import { MAIN } from '../../../shared/contracts.js';

export const SIMULATED = import.meta.env.VITE_SIMULATOR === '1';
const env = import.meta.env as Record<string, string | undefined>;

/** Public addresses that answer browsers. The security policy in vercel.json must list them too. */
export const RPCS = SIMULATED
  ? [`${location.origin}/api/sim/rpc`]
  : ['https://bsc-testnet-dataseed.bnbchain.org', 'https://bsc-testnet-rpc.publicnode.com'];
export const chain = SIMULATED
  ? defineChain({
      id: 31337,
      name: 'Local simulator',
      nativeCurrency: bscTestnet.nativeCurrency,
      rpcUrls: { default: { http: RPCS } },
    })
  : bscTestnet;

export const CUTIN: Hex = getAddress(env.VITE_CUTIN ?? MAIN);
export const TOKEN: Hex = getAddress(env.VITE_TOKEN ?? '0xbD875FBC6048461f703691793049Da082CeF9e78');
/** For what this browser remembers about one contract. After a new deployment, numbers and names start again. */
export const here = (kind: string, rest: string) => `${kind}:${CUTIN.toLowerCase()}:${rest.toLowerCase()}`;
export const explorer = (kind: 'tx' | 'address', id: string) => `https://testnet.bscscan.com/${kind}/${id}`;

export const cutInAbi = parseAbi([
  'function introduce(bytes32 encId, bytes proof) payable returns (uint256)',
  'function refundDeposit(uint256 introduction)',
  'function join(bytes32 encId, bytes proof, bytes32 encIntroducer, bytes introducerProof, bytes32 companyTag, uint256 expiry, bytes signature) returns (uint256)',
  'function linkWallet(address wallet)',
  'function cancelLink(address wallet)',
  'function acceptLink(uint256 client)',
  'function pay(bytes32 encAmount, bytes proof)',
  'function check(uint256 client, uint256 max)',
  'function payOut(uint256 client)',
  'function payoutOf(uint256 client) view returns (uint256 next, uint256 left)',
  'function confirmedOf(uint256 client, uint256 introduction) view returns (bytes32)',
  'function firmWithdraw()',
  'function firm() view returns (address)',
  'function feeBps() view returns (uint64)',
  'function cashbackBps() view returns (uint64)',
  'function depositAmount() view returns (uint256)',
  'function maxActivePerWallet() view returns (uint256)',
  'function introductionLifetime() view returns (uint64)',
  'function activeIntroductions(address) view returns (uint256)',
  'function introductionCount() view returns (uint256)',
  'function clientCount() view returns (uint256)',
  'function introductionInfo(uint256) view returns (address owner, uint64 expiresAt, bool depositRefunded)',
  'function clientInfo(uint256) view returns (address wallet, uint64 joinedAt, uint256 start, uint256 upTo, uint256 checked)',
  'function clientOf(address wallet) view returns (uint256)',
  'function linkOffered(address wallet, uint256 client) view returns (bool)',
  'function unpaidCashbackOf(uint256 client) view returns (bytes32)',
  'function unpaidFirm() view returns (bytes32)',
  'event Introduced(uint256 indexed introduction, address indexed owner, uint64 expiresAt)',
  'error WrongDeposit()',
  'error TooManyIntroductions()',
  'error SignatureExpired()',
  'error WrongSignature()',
  'error CompanyAlreadyJoined()',
  'error AlreadyClient()',
  'error UnknownClient()',
  'error NotClientWallet()',
  'error NoLinkOffer()',
  'error StillChecking()',
  'error NothingDue()',
  'error NotFirm()',
  'error NotExpired()',
  'error AlreadyRefunded()',
]);
export const tokenAbi = parseAbi([
  'function confidentialBalanceOf(address account) view returns (bytes32)',
  'function isOperator(address holder, address spender) view returns (bool)',
  'function setOperator(address operator, uint48 until)',
  'function confidentialTransfer(address to, bytes32 amount) returns (bytes32)',
]);
