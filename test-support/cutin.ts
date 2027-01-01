// Shared set-up for the CutIn tests. Everything here is local and mocked: the FHEVM simulator computes in
// cleartext, and the identity server is played by one of Hardhat's public test wallets.
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { network } from 'hardhat';
import { type Hex, parseAbiItem, parseEther, parseEventLogs, toHex, zeroAddress, zeroHash } from 'viem';

export const FEE_BPS = 400n;
export const CASHBACK_BPS = 100n;
export const DEPOSIT = parseEther('0.005');
export const LIFETIME = 90n * 24n * 3600n;
export const USD = 1_000_000n; // 6 decimals
export const START = 100_000n * USD;

// Who is who (index into Hardhat's test wallets).
export const FIRM = 0;
export const SERVER = 7;
export const CLIENT = 9;
export const CLIENT2 = 8;
export const STRANGER = 10;

const normalize = (domain: string) => domain.trim().toLowerCase();
/** The sealed ID: SHA-256 of the normalized domain, cut to 128 bits. */
export const companyId = (domain: string) =>
  BigInt('0x' + createHash('sha256').update(normalize(domain)).digest('hex').slice(0, 32));

const serverSecret = randomBytes(32); // new for every run; never stored
/** The public tag: HMAC(server secret, normalized domain). Not guessable without the secret. */
export const companyTag = (domain: string): Hex =>
  toHex(createHmac('sha256', serverSecret).update(normalize(domain)).digest());

type Options = Partial<Record<'maxActive' | 'feeBps' | 'cashbackBps' | 'deposit' | 'lifetime', bigint>>;
export async function setup(options: Options = {}) {
  const connection = await network.create();
  const { fhevm, viem, networkHelpers } = connection;
  const wallets = await viem.getWalletClients();
  const pub = await viem.getPublicClient();
  const helpers = fhevm.helpers;
  const address = (i: number) => wallets[i].account.address;
  const as = (i: number) => ({ account: wallets[i].account });

  const usdc = await viem.deployContract('TestUSDC');
  const token = await viem.deployContract('TestConfidentialUSDC', [usdc.address]);
  const cutIn = await viem.deployContract('CutIn', [
    token.address,
    address(FIRM),
    address(SERVER),
    options.feeBps ?? FEE_BPS,
    options.cashbackBps ?? CASHBACK_BPS,
    options.deposit ?? DEPOSIT,
    options.maxActive ?? 100n,
    options.lifetime ?? LIFETIME,
  ]);

  const now = () => networkHelpers.time.latest().then(BigInt);

  const sealId = async (domain: string, user: Hex, contract: Hex = cutIn.address) => {
    const e = await helpers.encryptUint128({
      value: companyId(domain),
      contractAddress: contract,
      userAddress: user,
    });
    return { handle: e.externalEuint128, proof: e.inputProof };
  };

  const sealedBy: { domain: string; i: number; until: bigint }[] = [];
  const introduce = async (i: number, domain: string, value = DEPOSIT) => {
    const { handle, proof } = await sealId(domain, address(i));
    const hash = await cutIn.write.introduce([handle, proof], { ...as(i), value });
    sealedBy.push({ domain: normalize(domain), i, until: (await now()) + (options.lifetime ?? LIFETIME) });
    return hash;
  };

  const signJoin = async (
    message: { client: Hex; encryptedId: Hex; companyTag: Hex; expiry: bigint },
    contract: Hex = cutIn.address,
    change: { signer?: number; chainId?: number } = {},
  ) =>
    wallets[change.signer ?? SERVER].signTypedData({
      domain: {
        name: 'CutIn',
        version: '1',
        chainId: change.chainId ?? (await pub.getChainId()),
        verifyingContract: contract,
      },
      types: {
        Join: [
          { name: 'client', type: 'address' },
          { name: 'encryptedId', type: 'bytes32' },
          { name: 'companyTag', type: 'bytes32' },
          { name: 'expiry', type: 'uint256' },
        ],
      },
      primaryType: 'Join',
      message,
    });

  /** What a client sends to `join`. Unless told otherwise, it names the first one who sealed it and has not expired. */
  const identity = async (
    i: number,
    domain: string,
    change: Partial<{ expiry: bigint; signer: number; chainId: number; contract: Hex; tag: Hex; introducer: Hex }> = {},
  ) => {
    const { handle, proof } = await sealId(domain, address(i));
    const expiry = change.expiry ?? (await now()) + 600n;
    const tag = change.tag ?? companyTag(domain);
    const message = { client: address(i), encryptedId: handle, companyTag: tag, expiry };
    const signature = await signJoin(message, change.contract, change);
    let named: number | undefined;
    for (const s of sealedBy)
      if (s.domain === normalize(domain) && s.until >= (await now()) + 1n) {
        named = s.i;
        break;
      }
    const who = change.introducer ?? (named === undefined ? zeroAddress : address(named));
    const n = await helpers.encryptAddress({ value: who, contractAddress: cutIn.address, userAddress: address(i) });
    return [handle, proof, n.externalEaddress, n.inputProof, tag, expiry, signature] as const;
  };

  const join = async (i: number, domain: string, introducer?: Hex) =>
    cutIn.write.join(await identity(i, domain, introducer ? { introducer } : {}), as(i));

  /** Give a wallet test money and let CutIn move it for one hour. */
  const fund = async (i: number, amount = START) => {
    await usdc.write.mint([address(i), amount]);
    await usdc.write.approve([token.address, amount], as(i));
    await token.write.wrap([address(i), amount], as(i));
    await approve(i);
  };
  const approve = async (i: number) => token.write.setOperator([cutIn.address, Number((await now()) + 3600n)], as(i));

  const pay = async (i: number, amount: bigint) => {
    const e = await helpers.encryptUint64({
      value: amount,
      contractAddress: cutIn.address,
      userAddress: address(i),
    });
    return cutIn.write.pay([e.externalEuint64, e.inputProof], as(i));
  };

  /** Real user decryption: works only if this wallet has access. */
  const read64 = (handle: Hex, i: number, contract: Hex = cutIn.address) =>
    helpers.decryptUint64({ euint64: handle, contractAddress: contract, userAddress: address(i) });
  const readBool = (handle: Hex, i: number) =>
    helpers.decryptBool({ ebool: handle, contractAddress: cutIn.address, userAddress: address(i) });

  /** A wallet's token balance, decrypted by its own holder. */
  const balance = async (i: number) => {
    const handle = await token.read.confidentialBalanceOf([address(i)]);
    return handle === zeroHash ? 0n : read64(handle, i, token.address);
  };
  /** CutIn's own token balance. Nobody may decrypt it, so the test peeks past the access rules. */
  const escrow = async () => {
    const handle = await token.read.confidentialBalanceOf([cutIn.address]);
    return handle === zeroHash ? 0n : fhevm.cleartextDb.readUint64({ euint64: handle });
  };

  const events = async (hash: Hex) =>
    parseEventLogs({ abi: cutIn.abi, logs: (await pub.getTransactionReceipt({ hash })).logs });
  /** Every access grant CutIn made in one transaction. */
  const grants = async (hash: Hex) =>
    parseEventLogs({
      abi: [parseAbiItem('event Allowed(address indexed caller, address indexed account, bytes32 handle)')],
      logs: (await pub.getTransactionReceipt({ hash })).logs,
    })
      .map((l) => l.args)
      .filter((a) => a.caller.toLowerCase() === cutIn.address.toLowerCase());
  const cost = async (hash: Hex) => {
    const { globalHCU, maxHCUDepth } = await fhevm.computeTransactionHCU(hash);
    return { hcu: globalHCU, depth: maxHCUDepth, gas: Number((await pub.getTransactionReceipt({ hash })).gasUsed) };
  };

  /** Every instruction (position, name, price) run by the given contracts, leaving out what they call into. */
  const trace = async (hash: Hex, contracts: Hex[]) => {
    type Step = { pc: number; op: string; depth: number; gasCost: number; stack: string[] };
    const request = pub.request as unknown as (r: unknown) => Promise<{ structLogs: Step[] }>;
    const options = { disableStorage: true, disableMemory: true };
    const { structLogs } = await request({ method: 'debug_traceTransaction', params: [hash, options] });
    const wanted = new Set(contracts.map((a) => BigInt(a)));
    const running: bigint[] = [0n, BigInt(String((await pub.getTransaction({ hash })).to))]; // contract at each call depth
    const steps: string[] = [];
    for (const { pc, op, depth, gasCost, stack } of structLogs) {
      const isCall = ['CALL', 'STATICCALL', 'DELEGATECALL', 'CALLCODE'].includes(op);
      if (isCall) running[depth + 1] = BigInt('0x' + String(stack.at(-2)).replace(/^0x/, ''));
      // The reported price of a call includes the gas passed on, so only its position is compared.
      if (wanted.has(running[depth])) steps.push(`${depth} ${pc} ${op} ${isCall ? '' : gasCost}`);
    }
    return steps;
  };

  return {
    ...{ grants, trace, connection, fhevm, viem, networkHelpers, wallets, pub, usdc, token, cutIn, address, as, now },
    ...{
      sealId,
      introduce,
      signJoin,
      identity,
      join,
      fund,
      approve,
      pay,
      read64,
      readBool,
      balance,
      escrow,
      events,
      cost,
    },
  };
}
