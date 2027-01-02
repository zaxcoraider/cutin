import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { CLIENT, CLIENT2, LIFETIME, STRANGER, USD, setup } from '../scripts/test-support/cutin.js';

const DAY = 24 * 3600;

void describe('CutIn: skipping expired introductions', () => {
  void it('skips only expired ones; the first live one still wins and skipped ones cannot be claimed', async () => {
    const t = await setup();
    // Same company six times, 20 days apart. Lifetime is 90 days.
    for (let i = 0; i < 6; i++) {
      if (i > 0) await t.networkHelpers.time.increase(20 * DAY);
      await t.introduce(i + 1, 'acme.com');
    }
    await t.cutIn.write.advanceFirstLive([100n]); // day 100: only number 0 (day 90) has expired
    assert.equal(await t.cutIn.read.firstLive(), 1n);
    await t.networkHelpers.time.increase(31 * DAY); // day 131: numbers 1 (day 110) and 2 (day 130) as well
    await t.cutIn.write.advanceFirstLive([1n], t.as(STRANGER)); // limited steps, by anyone
    assert.equal(await t.cutIn.read.firstLive(), 2n);
    await t.cutIn.write.advanceFirstLive([0n]);
    assert.equal(await t.cutIn.read.firstLive(), 2n);
    await t.cutIn.write.advanceFirstLive([2n ** 256n - 1n]);
    assert.equal(await t.cutIn.read.firstLive(), 3n);
    for (let i = 0n; i < 6n; i++) {
      const [, expiresAt] = await t.cutIn.read.introductionInfo([i]);
      assert.equal(expiresAt < (await t.now()), i < 3n); // skipped exactly when expired
    }

    await t.join(CLIENT, 'acme.com');
    const [, , start, upTo, checked] = await t.cutIn.read.clientInfo([0n]);
    assert.deepEqual([start, upTo, checked], [3n, 6n, 3n]);
    await t.cutIn.write.check([0n, 25n]);
    await t.fund(CLIENT);
    await t.pay(CLIENT, 10_000n * USD);
    for (const i of [0n, 1n, 2n]) {
      await t.viem.assertions.revertWithCustomError(t.cutIn.write.claim([0n, i]), t.cutIn, 'NotChecked');
      await t.viem.assertions.revertWithCustomError(t.cutIn.write.claimBatch([0n, i, 8n]), t.cutIn, 'NotChecked');
    }
    await t.cutIn.write.claimBatch([0n, 3n, 8n]);
    const balances = await Promise.all([1, 2, 3, 4, 5, 6].map((i) => t.balance(i)));
    assert.deepEqual(balances, [0n, 0n, 0n, 400n * USD, 0n, 0n]);
    await t.cutIn.write.refundDeposit([0n], t.as(1)); // skipped ones still get their deposit back
  });

  void it('an introduction is still live in its very last second', async () => {
    const t = await setup();
    await t.introduce(1, 'acme.com');
    const [, expiresAt] = await t.cutIn.read.introductionInfo([0n]);
    const args = await t.identity(CLIENT, 'acme.com', { expiry: expiresAt + 100n });
    await t.networkHelpers.time.setNextBlockTimestamp(expiresAt - 1n);
    await t.cutIn.write.advanceFirstLive([25n]);
    assert.equal(await t.cutIn.read.firstLive(), 0n);
    await t.networkHelpers.time.setNextBlockTimestamp(expiresAt);
    await t.cutIn.write.join(args, t.as(CLIENT));
    await t.cutIn.write.check([0n, 25n]);
    await t.fund(CLIENT);
    await t.pay(CLIENT, 10_000n * USD);
    await t.cutIn.write.claim([0n, 0n]);
    assert.equal(await t.balance(1), 400n * USD);

    const late = await setup();
    await late.introduce(1, 'acme.com');
    const [, end] = await late.cutIn.read.introductionInfo([0n]);
    await late.networkHelpers.time.setNextBlockTimestamp(end);
    await late.cutIn.write.advanceFirstLive([25n]);
    assert.equal(await late.cutIn.read.firstLive(), 0n); // exactly at the deadline: not skipped
    await late.cutIn.write.advanceFirstLive([25n]);
    assert.equal(await late.cutIn.read.firstLive(), 1n); // one second later: skipped
  });

  void it('advancing later does not change a client that already joined', async () => {
    const t = await setup();
    await t.introduce(1, 'acme.com');
    await t.join(CLIENT, 'acme.com');
    await t.networkHelpers.time.increase(Number(LIFETIME) + 1);
    await t.cutIn.write.advanceFirstLive([25n]);
    assert.equal(await t.cutIn.read.firstLive(), 1n);
    await t.join(CLIENT2, 'other.com'); // nothing left to check, so this client can pay at once
    await t.fund(CLIENT2);
    await t.pay(CLIENT2, USD);
    await t.cutIn.write.check([0n, 25n]);
    await t.fund(CLIENT);
    await t.pay(CLIENT, 10_000n * USD);
    await t.cutIn.write.claim([0n, 0n]);
    assert.equal(await t.balance(1), 400n * USD);
  });
});
