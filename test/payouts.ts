// The server that finishes payouts, against the local FHEVM simulator.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { parseEther } from 'viem';

import { memoryLimiter } from '../server/limits.js';
import { type PayoutConfig, createPayouts } from '../server/payouts.js';
import { CLIENT, CLIENT2, STRANGER, USD, setup } from '../scripts/test-support/cutin.js';

const world = async (change: Partial<PayoutConfig> = {}) => {
  const t = await setup();
  const payer = privateKeyToAccount(generatePrivateKey());
  await t.networkHelpers.setBalance(payer.address, parseEther('10'));
  const config: PayoutConfig = {
    chainId: await t.pub.getChainId(),
    contract: t.cutIn.address,
    payer,
    client: t.pub,
    maxGasPrice: 10n ** 11n,
    patience: { confirm: 5_000, pause: 20 },
    limiter: () => true,
    ...change,
  };
  const ask = async (body: unknown, method = 'POST', server = createPayouts(config)) => {
    const init =
      method === 'GET' ? { method } : { method, body: typeof body === 'string' ? body : JSON.stringify(body) };
    const res = await server(new Request('https://cutin.example/api/payouts', init));
    const { done, error } = (await res.json()) as { done?: boolean; error?: string };
    return { status: res.status, ...(error ? { error } : { done }) } as {
      status: number;
      done?: boolean;
      error?: string;
    };
  };
  for (let i = 0; i < 12; i++) await t.introduce(1 + (i % 6), i === 11 ? 'acme.com' : `c${i}.com`);
  await t.join(CLIENT, 'acme.com');
  await t.fund(CLIENT);
  const used = () => t.pub.getTransactionCount({ address: payer.address });
  const left = async (client = 0n) => (await t.cutIn.read.payoutOf([client]))[1];
  return { ...t, config, payer, ask, used, left };
};

void describe('payouts by our server', () => {
  void it('compares after joining and pays everyone after a payment, in order', async () => {
    const w = await world();
    assert.deepEqual(await w.ask({ client: '0' }), { status: 200, done: true });
    const [, , , upTo, checked] = await w.cutIn.read.clientInfo([0n]);
    assert.equal(checked, upTo);
    const paid = await w.pay(CLIENT, 10_000n * USD);
    assert.equal((await w.ask({ client: '0', after: paid })).done, true);
    assert.equal(await w.balance(6), 400n * USD);
    assert.equal(await w.balance(CLIENT), 90_100n * USD);
    assert.equal(await w.used(), 3); // one comparison, then 8 and 4 names
    // Nothing is left, so asking again costs nothing.
    assert.equal((await w.ask({ client: '0' })).done, true);
    assert.equal(await w.used(), 3);
  });

  void it('the backup finds payouts that nobody asked for, whoever the client is', async () => {
    const w = await world();
    await w.join(CLIENT2, 'other.com');
    await w.fund(CLIENT2);
    for (const c of [0n, 1n]) await w.cutIn.write.check([c, 25n]);
    await w.pay(CLIENT, 10_000n * USD);
    await w.pay(CLIENT2, 500n * USD);
    await w.cutIn.write.payOut([0n], w.as(STRANGER)); // started, then the page was closed
    assert.equal((await w.ask(undefined, 'GET')).done, true);
    assert.deepEqual([await w.left(0n), await w.left(1n)], [0n, 0n]);
    assert.equal(await w.balance(6), 400n * USD);
  });

  void it('a public node that is a block behind never makes us stop early or send a step twice', async () => {
    const w = await world();
    let refused = 0;
    /** Answers with the state of one block ago. Asked for a newer block, it says once that it does not have it yet. */
    const behind = new Proxy(w.pub, {
      get(target, name) {
        if (name !== 'readContract') return Reflect.get(target, name) as unknown;
        return async (call: Parameters<typeof target.readContract>[0]) => {
          const old = (await target.getBlockNumber({ cacheTime: 0 })) - 1n;
          if (call.blockNumber !== undefined && call.blockNumber > old && refused++ % 4 < 2)
            throw new Error('header not found');
          return target.readContract({ ...call, blockNumber: call.blockNumber ?? old });
        };
      },
    });
    const server = createPayouts({ ...w.config, client: behind });
    const joined = (await w.pub.getBlock({ includeTransactions: false })).transactions[0];
    assert.equal((await w.ask({ client: '0', after: joined }, 'POST', server)).done, true);
    assert.equal(await w.used(), 1);
    const paid = await w.pay(CLIENT, 10_000n * USD);
    assert.equal((await w.ask({ client: '0', after: paid }, 'POST', server)).done, true);
    assert.equal(await w.left(), 0n);
    assert.equal(await w.used(), 3);
    assert.equal(await w.balance(6), 400n * USD);
    assert.ok(refused > 0);
  });

  void it('asking many times at once does every step once', async () => {
    const w = await world();
    const server = createPayouts(w.config);
    await Promise.all([1, 2, 3, 4].map(() => w.ask({ client: '0' }, 'POST', server)));
    await w.pay(CLIENT, 10_000n * USD);
    await Promise.all([1, 2, 3, 4].map(() => w.ask({ client: '0' }, 'POST', server)));
    assert.equal(await w.used(), 3);
    assert.equal(await w.balance(6), 400n * USD);
  });

  void it('stops at its limits and with an empty wallet, and a visitor can still finish', async () => {
    const w = await world({ limiter: memoryLimiter(), perClient: 1 });
    const server = createPayouts(w.config);
    await w.ask({ client: '0' }, 'POST', server);
    await w.pay(CLIENT, 10_000n * USD);
    assert.equal((await w.ask({ client: '0' }, 'POST', server)).error, 'EMPTY');
    assert.equal(await w.used(), 1);
    await w.networkHelpers.setBalance(w.payer.address, 1_000n);
    assert.equal((await w.ask({ client: '0' })).error, 'EMPTY');
    while ((await w.left()) > 0n) await w.cutIn.write.payOut([0n], w.as(CLIENT));
    assert.equal(await w.balance(6), 400n * USD);
  });

  void it('refuses nonsense and too many requests', async () => {
    const w = await world({ limiter: memoryLimiter() });
    for (const body of [
      '',
      '{',
      'null',
      { client: 0 },
      { client: '-1' },
      { client: '1e3' },
      { client: '0', after: '0x1' },
      { client: '99' },
    ])
      assert.equal((await w.ask(body)).status, 400, JSON.stringify(body));
    const server = createPayouts(w.config);
    for (let i = 0; i < 60; i++) await w.ask('{', 'POST', server);
    assert.equal((await w.ask({ client: '0' }, 'POST', server)).status, 429);
  });
});
