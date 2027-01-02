import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { CLIENT, CLIENT2, DEPOSIT, FIRM, LIFETIME, STRANGER, USD, setup } from '../scripts/test-support/cutin.js';

void describe('CutIn: matching, expiry and money split', () => {
  void it('1. the first introducer wins and the second gets zero', async () => {
    const t = await setup();
    await t.introduce(1, 'other.com');
    await t.introduce(2, 'acme.com');
    await t.introduce(3, ' ACME.com '); // same company, sealed later
    await t.join(CLIENT, 'acme.com');
    await t.cutIn.write.check([0n, 25n]);
    await t.fund(CLIENT);
    await t.pay(CLIENT, 10_000n * USD);
    await t.cutIn.write.claimBatch([0n, 0n, 8n]);

    assert.deepEqual([await t.balance(1), await t.balance(2), await t.balance(3)], [0n, 400n * USD, 0n]);
    await t.cutIn.write.claimCashback([0n]);
    await t.cutIn.write.firmWithdraw(t.as(FIRM));
    assert.equal(await t.balance(CLIENT), (100_000n - 10_000n + 100n) * USD);
    assert.equal(await t.balance(FIRM), 9_500n * USD);
    assert.equal(await t.escrow(), 0n);
  });

  void it('2. an introduction made after the client joined gets zero', async () => {
    const t = await setup();
    await t.join(CLIENT, 'acme.com');
    await t.introduce(1, 'acme.com');
    await t.cutIn.write.check([0n, 25n]);
    await t.fund(CLIENT);
    await t.pay(CLIENT, 1_000n * USD);
    await t.viem.assertions.revertWithCustomError(t.cutIn.write.claim([0n, 0n], t.as(1)), t.cutIn, 'NotChecked');
    assert.equal(await t.balance(1), 0n);
    assert.equal(await t.read64(await t.cutIn.read.unpaidFirm(), FIRM), 1_000n * USD);
  });

  void it('3. an expired introduction gets zero and its deposit can be refunded', async () => {
    const t = await setup();
    await t.introduce(1, 'acme.com');
    await t.viem.assertions.revertWithCustomError(t.cutIn.write.refundDeposit([0n], t.as(1)), t.cutIn, 'NotExpired');
    await t.networkHelpers.time.increase(Number(LIFETIME) + 1);
    await t.introduce(2, 'acme.com'); // still fresh, so this one must win
    await t.join(CLIENT, 'acme.com');
    await t.cutIn.write.check([0n, 25n]);
    await t.fund(CLIENT);
    await t.pay(CLIENT, 10_000n * USD);

    await t.viem.assertions.revertWithCustomError(t.cutIn.write.claim([0n, 0n]), t.cutIn, 'NotChecked'); // not on the list
    assert.equal(await t.balance(1), 0n);
    await t.cutIn.write.claim([0n, 1n]);
    assert.equal(await t.balance(2), 400n * USD);

    await t.viem.assertions.revertWithCustomError(t.cutIn.write.refundDeposit([0n], t.as(2)), t.cutIn, 'NotIntroducer');
    await t.viem.assertions.balancesHaveChanged(t.cutIn.write.refundDeposit([0n], t.as(1)), [
      { address: t.cutIn.address, amount: -DEPOSIT },
    ]);
    await t.viem.assertions.revertWithCustomError(
      t.cutIn.write.refundDeposit([0n], t.as(1)),
      t.cutIn,
      'AlreadyRefunded',
    );
    assert.equal(await t.pub.getBalance({ address: t.cutIn.address }), DEPOSIT);
  });

  void it('3b. a client that joined in time still counts when the introduction expires before check()', async () => {
    const t = await setup();
    await t.introduce(1, 'acme.com');
    await t.join(CLIENT, 'acme.com');
    await t.networkHelpers.time.increase(Number(LIFETIME) + 1);
    await t.cutIn.write.refundDeposit([0n], t.as(1));
    await t.cutIn.write.check([0n, 25n]);
    await t.fund(CLIENT);
    await t.pay(CLIENT, 10_000n * USD);
    await t.cutIn.write.claim([0n, 0n]);
    assert.equal(await t.balance(1), 400n * USD);
  });

  void it('4. a payment from a linked second wallet still pays the introducer', async () => {
    const t = await setup();
    await t.introduce(1, 'acme.com');
    await t.join(CLIENT, 'acme.com');
    await t.cutIn.write.check([0n, 25n]);
    await t.fund(CLIENT2);
    const refuse = (p: Promise<unknown>, error: string) =>
      t.viem.assertions.revertWithCustomError(p, t.cutIn, error as never);

    await refuse(t.pay(CLIENT2, USD), 'UnknownClient');
    await refuse(t.cutIn.write.acceptLink([0n], t.as(CLIENT2)), 'NoLinkOffer');
    await t.cutIn.write.linkWallet([t.address(CLIENT2)], t.as(CLIENT));
    await refuse(t.pay(CLIENT2, USD), 'UnknownClient'); // an offer alone is not enough
    await t.cutIn.write.acceptLink([0n], t.as(CLIENT2));
    await refuse(t.cutIn.write.linkWallet([t.address(STRANGER)], t.as(CLIENT2)), 'NotClientWallet');

    await t.pay(CLIENT2, 10_000n * USD);
    await t.cutIn.write.claim([0n, 0n]);
    await t.cutIn.write.claimCashback([0n]);
    assert.equal(await t.balance(1), 400n * USD);
    assert.equal(await t.balance(CLIENT), 100n * USD); // cashback goes to the main wallet
    assert.equal(await t.balance(CLIENT2), 90_000n * USD);
  });

  void it('4b. the main wallet can cancel a link offer until it is accepted', async () => {
    const t = await setup();
    const refuse = (p: Promise<`0x${string}`>, error: string) =>
      t.viem.assertions.revertWithCustomError(p, t.cutIn, error as never);
    await t.join(CLIENT, 'acme.com');
    const wallet = t.address(CLIENT2);
    await refuse(t.cutIn.write.cancelLink([wallet], t.as(CLIENT)), 'NoLinkOffer');
    await t.cutIn.write.linkWallet([wallet], t.as(CLIENT));
    await refuse(t.cutIn.write.cancelLink([wallet], t.as(STRANGER)), 'UnknownClient');
    await t.cutIn.write.cancelLink([wallet], t.as(CLIENT));
    await refuse(t.cutIn.write.acceptLink([0n], t.as(CLIENT2)), 'NoLinkOffer');

    await t.cutIn.write.linkWallet([wallet], t.as(CLIENT)); // a new offer works again
    await t.cutIn.write.acceptLink([0n], t.as(CLIENT2));
    await refuse(t.cutIn.write.cancelLink([wallet], t.as(CLIENT)), 'NoLinkOffer'); // too late
    await refuse(t.cutIn.write.cancelLink([wallet], t.as(CLIENT2)), 'NotClientWallet');
    assert.equal(await t.cutIn.read.clientOf([wallet]), 0n);
  });

  void it('5. with no matching introduction the firm receives everything', async () => {
    const t = await setup();
    await t.introduce(1, 'other.com');
    await t.join(CLIENT, 'acme.com');
    await t.cutIn.write.check([0n, 25n]);
    await t.fund(CLIENT);
    await t.pay(CLIENT, 1_234n * USD);
    await t.cutIn.write.claim([0n, 0n]);
    await t.cutIn.write.claimCashback([0n]);
    await t.cutIn.write.firmWithdraw(t.as(FIRM));
    assert.deepEqual([await t.balance(1), await t.balance(FIRM)], [0n, 1_234n * USD]);
    assert.equal(await t.balance(CLIENT), (100_000n - 1_234n) * USD);
  });

  void it('10. 100 introductions work in batches, and all 100 claims pay the fee exactly once', async () => {
    const t = await setup();
    for (let i = 0; i < 100; i++) await t.introduce(1 + (i % 6), i === 97 ? 'acme.com' : `company${i}.com`);
    await t.join(CLIENT, 'acme.com');
    await t.fund(CLIENT);
    for (let n = 0; n < 4; n++) {
      await t.viem.assertions.revertWithCustomError(t.pay(CLIENT, USD), t.cutIn, 'StillChecking');
      await t.cutIn.write.check([0n, 25n]);
    }
    await t.pay(CLIENT, 10_000n * USD);
    for (let from = 0n; from < 100n; from += 8n) await t.cutIn.write.claimBatch([0n, from, 8n]);
    const paid = await Promise.all([1, 2, 3, 4, 5, 6].map((i) => t.balance(i)));
    assert.deepEqual(paid, [0n, 400n * USD, 0n, 0n, 0n, 0n]); // #97 belongs to wallet 2
  });

  void it('11. fee + cashback + firm share always equals the amount paid', async () => {
    const t = await setup({ feeBps: 333n, cashbackBps: 77n });
    await t.introduce(1, 'acme.com');
    await t.join(CLIENT, 'acme.com');
    await t.cutIn.write.check([0n, 25n]);
    await t.fund(CLIENT);
    const amounts = [0n, 1n, 7n, 29n, 30n, 129n, 9_999n, 10_001n, 1_234_567n, 987_654_321n, 33_333_333_333n];
    for (const amount of amounts) {
      const before = [await t.balance(1), await t.balance(CLIENT), await t.balance(FIRM)];
      await t.pay(CLIENT, amount);
      await t.cutIn.write.claim([0n, 0n]);
      await t.cutIn.write.claimCashback([0n]);
      await t.cutIn.write.firmWithdraw(t.as(FIRM));
      const fee = (await t.balance(1)) - before[0];
      const cashback = (await t.balance(CLIENT)) - before[1] + amount;
      const firm = (await t.balance(FIRM)) - before[2];
      assert.equal(fee, (amount * 333n) / 10_000n);
      assert.equal(cashback, (amount * 77n) / 10_000n);
      assert.equal(fee + cashback + firm, amount);
      assert.equal(await t.escrow(), 0n);
    }
  });

  void it('the largest possible payment does not overflow', async () => {
    const t = await setup();
    const max = 2n ** 64n - 1n;
    await t.introduce(1, 'acme.com');
    await t.join(CLIENT, 'acme.com');
    await t.cutIn.write.check([0n, 25n]);
    await t.fund(CLIENT, max);
    await t.pay(CLIENT, max);
    await t.cutIn.write.claim([0n, 0n]);
    assert.equal(await t.balance(1), (max * 400n) / 10_000n);
    assert.equal(
      await t.read64(await t.cutIn.read.unpaidFirm(), FIRM),
      max - (max * 400n) / 10_000n - (max * 100n) / 10_000n,
    );
  });
});
