// Rules of the wallet pages that can be checked without a browser.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Hex, TransactionReceipt } from 'viem';

import { readAmount } from '../shared/amount.js';
import { tryDirect } from '../shared/bypass.js';
import { type Info, ownNames } from '../shared/own-names.js';
import { type Net, type Waiting, whatHappened } from '../shared/replaced.js';

void describe('amount box', () => {
  void it('reads plain amounts exactly', () => {
    const plain = {
      '10000': 10_000,
      '10,000': 10_000,
      '10,000.50': 10_000.5,
      ' 7 ': 7,
      '0.01': 0.01,
      '1,234,567.8': 1_234_567.8,
    };
    for (const [text, dollars] of Object.entries(plain))
      assert.equal(readAmount(text), BigInt(Math.round(dollars * 1e6)));
    assert.equal(readAmount('0'), 0n);
  });
  void it('refuses everything that could mean two things', () => {
    for (const text of [
      '10,50',
      '1e4',
      '0x10',
      '1.000',
      '1.000,50',
      '1,0000',
      ',100',
      '10.',
      '.5',
      '-5',
      '+5',
      '$5',
      '1 000',
      '',
      'ten',
      '1'.repeat(13),
    ])
      assert.equal(readAmount(text), undefined, text);
  });
});

void describe('a visitor’s own names', () => {
  const world = (size: number, mine: Record<number, boolean>) => {
    const asked: bigint[] = [];
    const read = (ids: bigint[]) => {
      asked.push(...ids);
      return Promise.resolve(
        ids.map((id): Info => [Number(id) in mine ? '0xME' : '0xother', id, mine[Number(id)] ?? false]),
      );
    };
    const active = BigInt(Object.values(mine).filter((refunded) => !refunded).length);
    return { asked, find: (known: bigint[] = []) => ownNames(read, '0xme', BigInt(size), active, known) };
  };
  void it('finds one with a deposit behind 1,000 newer ones', async () => {
    assert.deepEqual(
      (await world(1_005, { 3: false }).find()).map((n) => n.id),
      [3n],
    );
  });
  void it('finds it at once when this browser remembers it', async () => {
    const w = world(1_005, { 3: false });
    assert.deepEqual(
      (await w.find([3n, 9_999n])).map((n) => n.id),
      [3n],
    );
    assert.ok(w.asked.length <= 201, String(w.asked.length));
  });
  void it('lists returned deposits that are recent or remembered, and handles none at all', async () => {
    assert.deepEqual(
      (await world(500, { 2: true, 450: true, 30: false }).find([2n])).map((n) => n.id),
      [450n, 30n, 2n],
    );
    assert.deepEqual(await world(0, {}).find(), []);
  });
});

void describe('a transaction that is replaced in the wallet', () => {
  const ME = '0xaa' as Hex;
  const tx: Waiting = { address: ME, hash: '0x1', nonce: 5, isSure: true, to: '0xc0', data: '0xda7a', since: 10n };
  const ok = (hash: Hex) => ({ transactionHash: hash, status: 'success' }) as unknown as TransactionReceipt;
  const mined = (hash: Hex, change: object = {}) => ({
    hash,
    from: ME,
    to: '0xc0' as Hex,
    nonce: 5,
    input: '0xda7a' as Hex,
    ...change,
  });
  const net = (count: number, blocks: Record<number, ReturnType<typeof mined>[]>, late = 0): Net => {
    let asked = 0;
    return {
      receipt: (hash) => {
        const isThere =
          Object.values(blocks)
            .flat()
            .some((t) => t.hash === hash) && asked++ >= late;
        return Promise.resolve(isThere ? ok(hash) : undefined);
      },
      count: () => Promise.resolve(count),
      newestBlock: () => Promise.resolve(30n),
      block: (n) => Promise.resolve(blocks[Number(n)] ?? []),
      pause: () => Promise.resolve(),
    };
  };
  const what = async (n: Net, change: Partial<Waiting> = {}) => (await whatHappened(n, { ...tx, ...change })).what;

  void it('waits while nothing has used its number', async () => {
    assert.equal(await what(net(5, {})), 'waiting');
  });
  void it('does not call it cancelled when a node is only slow', async () => {
    assert.equal(await what(net(6, { 12: [mined('0x1')] }, 2)), 'done');
  });
  void it('follows one that was sent again with a higher fee', async () => {
    const a = await whatHappened(net(6, { 14: [mined('0x2')] }), tx);
    assert.ok(a.what === 'done' && a.receipt.transactionHash === '0x2');
  });
  void it('says cancelled when something else took its number', async () => {
    assert.equal(await what(net(6, { 14: [mined('0x2', { to: ME, input: '0x' })] })), 'cancelled');
  });
  void it('never says cancelled without proof, because that would allow paying twice', async () => {
    assert.equal(await what(net(6, {})), 'unknown');
    assert.equal(await what(net(6, { 14: [mined('0x2', { input: '0x' })] }), { isSure: false }), 'unknown');
    assert.equal(await what(net(6, { 14: [mined('0x2', { from: '0xbb', input: '0x' })] })), 'unknown');
    // Mined again with a higher fee, but the receipt is not there yet.
    assert.equal(await what(net(6, { 14: [mined('0x2')] }, 99)), 'unknown');
  });
});

void describe('the test that tries to get around Nym', () => {
  const url = 'https://node.example/rpc';
  const run = (works: boolean, refused?: string) => {
    let tell: (url: string) => void = () => undefined;
    return tryDirect(
      () => (works ? Promise.resolve() : Promise.reject(new TypeError('Failed to fetch'))),
      (on) => {
        tell = on;
        return () => undefined;
      },
      url,
      () => {
        if (refused) tell(refused);
        return Promise.resolve();
      },
    );
  };
  void it('says blocked only when the browser reports it', async () => {
    assert.equal(await run(false, 'https://node.example/rpc'), 'blocked');
    assert.equal(await run(false, 'https://node.example'), 'blocked');
    assert.equal(await run(false), 'no result'); // the network is down
    assert.equal(await run(false, 'https://other.example'), 'no result');
    assert.equal(await run(true), 'got out');
  });
});
