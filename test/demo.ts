// The live demo's server, run against the local FHEVM simulator. The real network is covered by scripts/live-runs.ts.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseTransaction, recoverTransactionAddress } from 'viem';

import { createDemoServer } from '../server/demo.js';
import { countKits } from '../server/demo-kits.js';
import { memoryLimiter } from '../server/limits.js';
import { USD } from '../scripts/test-support/cutin.js';
import { askDemo, readyFor, setupDemo, visit } from '../scripts/test-support/demo.js';

const EXPECTED = { ana: 400, ben: 0, client: 100, firm: 9_500 };

void describe('live demo', () => {
  void it('runs the whole story and pays the right people', async () => {
    const s = await setupDemo(2);
    const { txs, results, compared } = await visit(s.demo, 'pine-and-co');
    assert.deepEqual(results, EXPECTED);
    assert.equal(compared, 2);
    assert.deepEqual(
      txs.map((t) => t.label),
      ["Ben's guess", "Ana's seal", 'Joining', 'Comparing', 'The payment', 'Ana and Ben', 'Cashback'],
    );
    for (const { hash } of txs)
      assert.equal((await s.pub.getTransactionReceipt({ hash: hash as `0x${string}` })).status, 'success');
    // The next visitor gets other wallets, and only their own payment counts as the firm's share.
    assert.deepEqual((await visit(s.demo)).results, EXPECTED);
  });

  void it('serves five visitors at the same time', async () => {
    const s = await setupDemo(6);
    const five = await Promise.all(['a', 'b', 'c', 'd', 'e'].map(() => visit(s.demo)));
    for (const v of five) assert.deepEqual(v.results, EXPECTED);
    assert.equal(new Set(five.flatMap((v) => v.txs.map((t) => t.hash))).size, five.flatMap((v) => v.txs).length);
  });

  void it('pays when more than eight sealed names lie between Ana and Ben, and compares more than 25', async () => {
    const s = await setupDemo(1, {}, { deposit: 0n, maxActive: 10n });
    const { run } = await askDemo(s.demo, 'start', { company: 'harbor-studio' });
    const prepared = await readyFor(s.demo, 'seal', run);
    // Ana's seal arrives late, after 27 others.
    let held: (() => Promise<unknown>) | undefined;
    const ana = s.wallets(0, 'ana').address.toLowerCase();
    const slow = createDemoServer({
      ...s.config,
      patience: { confirm: 60_000, open: 2_000, pause: 20 },
      broadcast: async (raw) => {
        const from = recoverTransactionAddress({ serializedTransaction: raw as never });
        if ((await from).toLowerCase() === ana && !held) {
          held = () => s.config.broadcast(raw);
          return;
        }
        if ((await from).toLowerCase() !== ana) await s.config.broadcast(raw);
      },
    });
    const sealing = askDemo(slow, 'step', { run, step: 'seal', prepared });
    for (let i = 0; !held || (await s.cutIn.read.introductionCount()) === 0n; i++) {
      assert.ok(i < 250, 'the first seal never arrived');
      await new Promise((r) => setTimeout(r, 20));
    }
    for (let i = 0; i < 27; i++) await s.introduce(3 + (i % 3), 'other.com', 0n);
    await held();
    let current = (await sealing).run;
    let compared;
    let labels: string[] = [];
    for (const step of ['join', 'pay', 'claim'] as const) {
      const prepared = await readyFor(s.demo, step, current);
      const a = await askDemo(s.demo, 'step', { run: current, step, prepared });
      assert.equal(a.error, undefined, step);
      current = a.run;
      compared = a.compared;
      labels = (a.txs ?? []).map((t) => t.label);
    }
    assert.equal(compared, 29);
    assert.deepEqual(labels, ['Ben', 'Ana', 'Cashback']);
    assert.equal((await askDemo(s.demo, 'open', { run: current, reader: 'ana' })).dollars, 400);
    assert.equal((await askDemo(s.demo, 'open', { run: current, reader: 'ben' })).dollars, 0);
  });

  void it('pays once, however often a step is asked for', async () => {
    const s = await setupDemo(1);
    let run = (await askDemo(s.demo, 'start', { company: 'harbor-studio' })).run;
    for (const step of ['seal', 'join', 'pay', 'claim'] as const) {
      const prepared = await readyFor(s.demo, step, run);
      const body = { run, step, prepared };
      // Twice at once, then once more, as an impatient visitor or a lost answer would.
      const answers = [...(await Promise.all([1, 2].map(() => askDemo(s.demo, 'step', body))))];
      answers.push(await askDemo(s.demo, 'step', body));
      for (const a of answers) {
        assert.equal(a.error, undefined, step);
        assert.deepEqual(a.txs, answers[0].txs);
      }
      run = answers[0].run;
    }
    const client = s.wallets(0, 'client').address;
    const left = await s.fhevm.cleartextDb.readUint64({ euint64: await s.token.read.confidentialBalanceOf([client]) });
    assert.equal(left, 100n * USD); // paid 10,000 once and got 100 back
    assert.equal((await askDemo(s.demo, 'open', { run, reader: 'firm' })).dollars, 9_500);
  });

  void it('sends one payment even if the network keeps dropping it at first', async () => {
    let drops = 0;
    const s = await setupDemo(1);
    const demo = createDemoServer({
      ...s.config,
      patience: { confirm: 20_000, open: 2_000, pause: 20 },
      broadcast: (raw) => {
        const isPay = parseTransaction(raw).nonce === 3 || parseTransaction(raw).nonce === 4;
        return isPay && drops++ < 1 ? Promise.reject(new Error('dropped')) : s.config.broadcast(raw);
      },
    });
    assert.deepEqual((await visit(demo)).results, EXPECTED);
    assert.ok(drops > 1);
  });

  void it('says that it is slow, and the same step works later', async () => {
    const s = await setupDemo(1);
    const stuck = createDemoServer({
      ...s.config,
      patience: { confirm: 200, open: 200, pause: 20 },
      broadcast: () => Promise.reject(new Error('down')),
    });
    const { run } = await askDemo(s.demo, 'start', { company: 'harbor-studio' });
    const prepared = await readyFor(s.demo, 'seal', run);
    const first = await askDemo(stuck, 'step', { run, step: 'seal', prepared });
    assert.deepEqual([first.error, first.status], ['SLOW', 504]);
    assert.equal((await askDemo(s.demo, 'step', { run, step: 'seal', prepared })).error, undefined);
  });

  void it('gives a taken wallet to one visitor only', async () => {
    const s = await setupDemo(1);
    // Two copies of the server cannot see what the other handed out.
    const other = createDemoServer(s.config);
    const [a, b] = await Promise.all([s.demo, other].map((d) => askDemo(d, 'start', { company: 'harbor-studio' })));
    const ready = await Promise.all([a, b].map((x) => readyFor(s.demo, 'seal', x.run)));
    const one = await askDemo(s.demo, 'step', { run: a.run, step: 'seal', prepared: ready[0] });
    const two = await askDemo(other, 'step', { run: b.run, step: 'seal', prepared: ready[1] });
    assert.equal(one.error, undefined);
    assert.deepEqual([two.error, two.status], ['TAKEN', 409]);
    assert.equal((await askDemo(s.demo, 'start', { company: 'harbor-studio' })).error, 'BUSY');
  });

  void it('refuses changed notes, wrong order and nonsense', async () => {
    const s = await setupDemo(1);
    const { run = '' } = await askDemo(s.demo, 'start', { company: 'harbor-studio' });
    const prepared = await readyFor(s.demo, 'seal', run);
    const [text, mac] = run.split('.');
    const forged = Buffer.from(
      JSON.stringify({ ...(JSON.parse(Buffer.from(text, 'base64url').toString()) as object), kit: 5 }),
    ).toString('base64url');
    const bad: [Parameters<typeof askDemo>[1], unknown][] = [
      ['start', { company: 'acme.com' }],
      ['start', 'not json'],
      ['start', 'null'],
      ['start', 'x'.repeat(70_000)],
      ['prepare', { run, part: 'claim' }],
      ['prepare', { run: `${forged}.${mac}`, part: 'ana' }],
      ['prepare', { run: prepared[0], part: 'ana' }], // a real note of the wrong kind
      ['step', { run, step: 'seal' }],
      ['step', { run, step: 'seal', prepared: [prepared[0], `${String(prepared[1])}x`] }],
      ['step', { run, step: 'seal', prepared: [prepared[1], prepared[0]] }], // swapped
      ['step', { run, step: 'seal', prepared: prepared[0] }],
      ['step', { run, step: 'join', prepared }],
      ['step', { run, step: 'pay', prepared }],
      ['step', { run, step: 'claim' }],
      ['step', { run, step: 'constructor', prepared }],
      ['open', { run, reader: 'ana' }],
      ['open', { run, reader: 'toString' }],
    ];
    for (const [name, body] of bad)
      assert.equal((await askDemo(s.demo, name, body)).error, 'BAD_REQUEST', JSON.stringify(body).slice(0, 60));
    assert.equal(s.sent.length, 0);
    s.clock.ahead += 1_801;
    assert.equal((await askDemo(s.demo, 'step', { run, step: 'seal', prepared })).error, 'EXPIRED');
  });

  void it('stops at the limits', async () => {
    const s = await setupDemo(3);
    const daily = createDemoServer({ ...s.config, runsPerDay: 1 });
    assert.deepEqual((await visit(daily)).results, EXPECTED);
    assert.equal((await askDemo(daily, 'start', { company: 'harbor-studio' })).error, 'BUSY');
    s.clock.ahead += 86_500; // a little extra, because the simulator's clock runs ahead
    assert.equal((await askDemo(daily, 'start', { company: 'harbor-studio' })).error, undefined);

    const limited = createDemoServer({ ...s.config, limiter: memoryLimiter() });
    const answers = [];
    for (let i = 0; i < 31; i++) answers.push(await askDemo(limited, 'start', { company: 'nobody' }));
    assert.equal(answers[29].error, 'BAD_REQUEST');
    assert.equal(answers[30].error, 'TOO_MANY_REQUESTS');

    const expensive = createDemoServer({
      ...s.config,
      client: { ...s.config.client, getGasPrice: () => Promise.resolve(10n ** 12n) },
    });
    assert.equal((await askDemo(expensive, 'start', { company: 'harbor-studio' })).error, 'BUSY');
  });

  void it('names sealed by outsiders do not use up the daily runs', async () => {
    const s = await setupDemo(2, { runsPerDay: 2 }, { deposit: 0n, maxActive: 100n });
    for (let i = 0; i < 20; i++) await s.introduce(3, 'junk.com', 0n); // ten times the daily limit, one wallet
    assert.equal((await askDemo(s.demo, 'start', { company: 'harbor-studio' })).error, undefined);
    assert.deepEqual((await visit(s.demo)).results, EXPECTED);
    assert.equal((await s.demo.usage()).today, 1);
  });

  void it('pays the deposit, and an outside wallet can have only one live name', async () => {
    const s = await setupDemo(1);
    const deposit = await s.cutIn.read.depositAmount();
    assert.ok(deposit > 0n);
    await s.introduce(3, 'junk.com', deposit);
    await assert.rejects(s.introduce(3, 'junk.com', deposit), /TooManyIntroductions/);
    await assert.rejects(s.introduce(4, 'junk.com', 0n), /WrongDeposit/);
    assert.deepEqual((await visit(s.demo)).results, EXPECTED);
  });

  void it('gives one visitor a limited number of runs a day, and a retry does not count', async () => {
    const s = await setupDemo(3, { limiter: memoryLimiter(), runsPerVisitor: 1 });
    const start = () => askDemo(s.demo, 'start', { company: 'harbor-studio' });
    const [{ run }, second] = [await start(), await start()];
    const prepared = await readyFor(s.demo, 'seal', run);
    for (let i = 0; i < 3; i++)
      assert.equal((await askDemo(s.demo, 'step', { run, step: 'seal', prepared })).error, undefined);
    const more = { run: second.run, step: 'seal', prepared: await readyFor(s.demo, 'seal', second.run) };
    assert.equal((await askDemo(s.demo, 'step', more)).error, 'TOO_MANY_REQUESTS');
    s.clock.ahead += 86_500;
    const later = (await start()).run;
    const ready = await readyFor(s.demo, 'seal', later);
    assert.equal((await askDemo(s.demo, 'step', { run: later, step: 'seal', prepared: ready })).error, undefined);
  });

  void it('does not use wallets that approved another contract', async () => {
    const s = await setupDemo(2);
    const other = await s.viem.deployContract('CutIn', [
      ...[s.token.address, s.address(0), s.address(7)],
      ...[400n, 100n, 0n, 1n, 3_600n],
    ] as never);
    const moved = createDemoServer({ ...s.config, contract: other.address });
    assert.equal((await askDemo(moved, 'start', { company: 'harbor-studio' })).error, 'BUSY');
  });

  void it('skips expired names before joining', async () => {
    const s = await setupDemo(2);
    await visit(s.demo);
    await s.networkHelpers.time.increase(3_700);
    s.clock.ahead += 3_700;
    const { txs, results, compared } = await visit(s.demo);
    assert.deepEqual(results, EXPECTED);
    assert.equal(compared, 2);
    assert.equal(txs.length, 7); // joining skips them itself, without an extra transaction
    assert.equal(await s.cutIn.read.firstLive(), 2n);
  });

  void it('says so when the network is down, and logs nothing about the visitor', async (t) => {
    const s = await setupDemo(1);
    const logged: string[] = [];
    t.mock.method(console, 'error', (line: string) => logged.push(line));
    const fail = () => Promise.reject(new Error('secret detail'));
    const down = createDemoServer({
      ...s.config,
      client: { ...s.config.client, getTransactionCount: fail, readContract: fail, getChainId: fail } as never,
    });
    const a = await askDemo(down, 'start', { company: 'harbor-studio' });
    assert.deepEqual([a.error, a.status], ['NETWORK', 503]);
    assert.deepEqual(logged, ['demo start: Error']);
  });

  void it('counts prepared wallets', async () => {
    const s = await setupDemo(5);
    assert.equal(await countKits(s.config.client, s.wallets, s.cutIn.address), 5);
    const none = await setupDemo(0);
    assert.equal(await countKits(none.config.client, none.wallets, none.cutIn.address), 0);
    assert.equal((await askDemo(none.demo, 'start', { company: 'harbor-studio' })).error, 'BUSY');
    assert.equal(
      new Set([0, 1].flatMap((k) => ['ana', 'ben', 'client'].map((r) => s.wallets(k, r as never).address))).size,
      6,
    );
  });
});
