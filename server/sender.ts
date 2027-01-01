// Sends transactions from one of our own test wallets, without ever sending the same thing twice.
import { type Hex, type LocalAccount, type PublicClient, keccak256 } from 'viem';

export type SendProblem = 'EMPTY' | 'TRY_AGAIN';
export class NotSent extends Error {
  readonly code: SendProblem;
  constructor(code: SendProblem) {
    super(code);
    this.code = code;
  }
}
/** Another transaction took this one's number, so this one can never count. */
class Taken extends Error {}

export type Tx = { to: Hex; value?: bigint; data?: Hex };
export type SenderConfig = {
  chainId: number;
  account: LocalAccount;
  client: PublicClient;
  maxGasPrice: bigint;
  patience?: { confirm: number; pause: number }; // milliseconds
};
const pauseFor = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function createSender({ client, account, chainId, maxGasPrice, ...config }: SenderConfig) {
  const patience = config.patience ?? { confirm: 30_000, pause: 700 };
  let last: Promise<unknown> = Promise.resolve();
  /** Transactions from one wallet need consecutive numbers, so this copy of the server sends one at a time. */
  const inTurn = <T>(work: () => Promise<T>) => {
    const mine = last.then(work, work);
    last = mine.catch(() => undefined);
    return mine;
  };

  /** Sent, but not confirmed yet. Until it is settled, the same request can only wait for it, never send another. */
  type Waiting = { hash: Hex; signed: Hex; nonce: number };
  const waiting = new Map<string, Waiting>();
  const receiptOf = (hash: Hex) => client.getTransactionReceipt({ hash }).catch(() => undefined);

  async function settle(key: string, { hash, signed, nonce }: Waiting): Promise<Hex> {
    for (const start = Date.now(); Date.now() - start < patience.confirm;) {
      // Asked before the receipt: if the number is used and ours still has no receipt, another transaction took it.
      const used = await client.getTransactionCount({ address: account.address }).catch(() => 0);
      const receipt = await receiptOf(hash);
      if (receipt) {
        waiting.delete(key);
        if (receipt.status !== 'success') throw new NotSent('TRY_AGAIN');
        return hash;
      }
      if (used > nonce) {
        await pauseFor(patience.pause * 3); // nodes can be slightly behind each other
        if (await receiptOf(hash)) continue;
        waiting.delete(key);
        throw new Taken();
      }
      // The very same transaction again. It can count only once.
      await client.sendRawTransaction({ serializedTransaction: signed }).catch(() => undefined);
      await pauseFor(patience.pause);
    }
    throw new NotSent('TRY_AGAIN');
  }

  /**
   * `key` names what this is for. `make` decides what to send, or undefined for nothing. It runs in turn, so two requests
   * at once cannot both pass its checks.
   */
  return (key: string, make: () => Promise<Tx | undefined>): Promise<Hex | undefined> =>
    inTurn(async () => {
      const earlier = waiting.get(key);
      if (earlier) {
        try {
          return await settle(key, earlier);
        } catch (error) {
          if (!(error instanceof Taken)) throw error; // otherwise it can never arrive, so a new one is safe
        }
      }
      if ((await client.getChainId()) !== chainId) throw new Error('Wrong chain');
      const tx = await make();
      if (!tx) return undefined;
      const gasPrice = await client.getGasPrice();
      if (gasPrice > maxGasPrice) throw new NotSent('TRY_AGAIN');
      const balance = await client.getBalance({ address: account.address });
      if (balance < (tx.value ?? 0n) + 21_000n * gasPrice) throw new NotSent('EMPTY');
      const gas = tx.data ? ((await client.estimateGas({ account: account.address, ...tx })) * 125n) / 100n : 21_000n;
      if (balance < (tx.value ?? 0n) + gas * gasPrice) throw new NotSent('EMPTY');
      // Another copy of the server can take the same number. Then ours can never count, and we take the next one.
      for (let attempt = 1; ; attempt++) {
        const nonce = await client.getTransactionCount({ address: account.address, blockTag: 'pending' });
        const signed = await account.signTransaction({ type: 'legacy', chainId, nonce, gas, gasPrice, ...tx });
        const mine = { hash: keccak256(signed), signed, nonce };
        waiting.set(key, mine);
        try {
          await client.sendRawTransaction({ serializedTransaction: signed });
        } catch (error) {
          // "Already known" means it was sent, and a lost answer may mean it. Then we wait for this one.
          const isRefused = /insufficient funds|underpriced|intrinsic gas|gas limit/i.test(String(error));
          if (isRefused && !(await receiptOf(mine.hash))) {
            waiting.delete(key);
            if (!/replacement/i.test(String(error)) || attempt === 3) throw error;
            continue;
          }
        }
        try {
          return await settle(key, mine);
        } catch (error) {
          if (!(error instanceof Taken) || attempt === 3) throw error;
        }
      }
    });
}
