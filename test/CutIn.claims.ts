import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Hex } from 'viem';

import { CLIENT, CLIENT2, DEPOSIT, FIRM, LIFETIME, STRANGER, USD, setup } from '../scripts/test-support/cutin.js';

/** Wallet 1 loses, wallet 2 wins, wallet 3 loses; the client has paid $10,000. */
async function paid() {
  const t = await setup();
  await t.introduce(1, 'other.com');
  await t.introduce(2, 'acme.com');
  await t.introduce(3, 'acme.com');
  await t.join(CLIENT, 'acme.com');
  await t.cutIn.write.check([0n, 25n]);
  await t.fund(CLIENT);
  await t.pay(CLIENT, 10_000n * USD);
  return t;
}

void describe('CutIn: claims', () => {
  void it('6. two payments and repeated claims never pay twice', async () => {
    const t = await paid();
    await t.cutIn.write.claim([0n, 1n]);
    await t.cutIn.write.claim([0n, 1n]);
    assert.equal(await t.balance(2), 400n * USD);
    await t.pay(CLIENT, 5_000n * USD);
    await t.cutIn.write.claimBatch([0n, 0n, 8n]);
    await t.cutIn.write.claimBatch([0n, 0n, 8n]);
    assert.equal(await t.balance(2), 600n * USD);
    for (let n = 0; n < 2; n++) {
      await t.cutIn.write.claimCashback([0n]);
      await t.cutIn.write.firmWithdraw(t.as(FIRM));
    }
    assert.equal(await t.balance(CLIENT), (100_000n - 15_000n + 150n) * USD);
    assert.equal(await t.balance(FIRM), 14_250n * USD);
    assert.equal(await t.escrow(), 0n);
  });

  void it('A. losers claimed first do not erase the winner money', async () => {
    const t = await paid();
    await t.cutIn.write.claim([0n, 0n]);
    await t.cutIn.write.claim([0n, 2n]);
    await t.cutIn.write.claim([0n, 0n]);
    assert.deepEqual([await t.balance(1), await t.balance(3)], [0n, 0n]);
    await t.cutIn.write.claim([0n, 1n]);
    assert.equal(await t.balance(2), 400n * USD);
  });

  void it('A. a stranger triggers claims and the money goes to the owners', async () => {
    const t = await paid();
    await t.cutIn.write.claim([0n, 1n], t.as(STRANGER));
    await t.cutIn.write.claimCashback([0n], t.as(STRANGER));
    assert.equal(await t.balance(2), 400n * USD);
    assert.equal(await t.balance(CLIENT), 90_100n * USD);
    assert.equal(await t.balance(STRANGER), 0n);
    await t.viem.assertions.revertWithCustomError(t.cutIn.write.firmWithdraw(t.as(STRANGER)), t.cutIn, 'NotFirm');
  });

  void it('D. winner, loser and expired claims look the same from outside', async () => {
    const t = await setup();
    // Joining skips 100 expired names, so the 101st is still on the list.
    for (let n = 0; n < 100; n++) await t.introduce(5 + (n % 2), 'junk.com');
    await t.introduce(4, 'acme.com');
    await t.networkHelpers.time.increase(Number(LIFETIME) + 1); // wallet 4 is now expired
    await t.introduce(1, 'other.com');
    await t.introduce(2, 'acme.com');
    await t.introduce(3, 'acme.com');
    await t.join(CLIENT, 'acme.com');
    await t.cutIn.write.check([0n, 25n]);
    await t.fund(CLIENT);
    await t.pay(CLIENT, 10_000n * USD);
    await t.cutIn.write.claim([0n, 101n]); // warm-up: the first claim writes to a fresh slot, whoever it is for

    /** What an outsider sees: every log in order (this includes each FHE operation), and the FHE cost. */
    const look = async (hash: Hex) => {
      const { logs } = await t.pub.getTransactionReceipt({ hash });
      const { hcu, depth } = await t.cost(hash);
      return {
        hcu,
        depth,
        logs: logs.map((l) => `${l.address} ${String(l.topics[0])} ${l.topics.length} ${l.data.length}`),
      };
    };
    const claims = [];
    for (const i of [102n, 103n, 100n]) {
      const hash = await t.cutIn.write.claim([0n, i]);
      claims.push({ seen: await look(hash), executed: await t.trace(hash, [t.cutIn.address, t.token.address]) });
    }
    const [winner, loser, expired] = claims;
    assert.ok(winner.seen.logs.length > 10 && winner.executed.length > 1_000);
    for (const other of [loser, expired]) {
      assert.deepEqual(other.seen, winner.seen);
      // Total gas is NOT compared: the local simulator stores results in cleartext, so a non-zero result costs it
      // 19,900 gas more. The live network has no such store. Instead, every instruction that CutIn and the token
      // execute, and its price, must be the same.
      assert.equal(other.executed.length, winner.executed.length);
      assert.equal(
        other.executed.findIndex((step, n) => step !== winner.executed[n]),
        -1,
      );
    }
    assert.equal(await t.balance(2), 400n * USD);
  });

  void it('D. a batch emits one identical event per introduction and clamps to the checked range', async () => {
    const t = await paid();
    const events = await t.events(await t.cutIn.write.claimBatch([0n, 0n, 2n ** 256n - 1n], t.as(STRANGER)));
    assert.deepEqual(
      events.map((e) => [e.eventName, (e.args as { introduction: bigint }).introduction]),
      [0n, 1n, 2n].map((i) => ['Claimed', i]),
    );
    assert.deepEqual([await t.balance(1), await t.balance(2), await t.balance(3)], [0n, 400n * USD, 0n]);
  });

  void it('E. never-checked introductions cannot be claimed, whatever they contain', async () => {
    const t = await setup();
    await t.introduce(1, 'acme.com');
    await t.introduce(2, 'acme.com');
    await t.join(CLIENT, 'acme.com');
    await t.introduce(3, 'acme.com'); // late: never checked
    await t.introduce(4, 'other.com'); // late: never checked
    await t.cutIn.write.check([0n, 1n]); // only the first one
    for (const i of [1n, 2n, 3n, 99n]) {
      await t.viem.assertions.revertWithCustomError(t.cutIn.write.claim([0n, i]), t.cutIn, 'NotChecked');
      await t.viem.assertions.revertWithCustomError(t.cutIn.write.claimBatch([0n, i, 8n]), t.cutIn, 'NotChecked');
    }
    await t.cutIn.write.claimBatch([0n, 0n, 8n]); // stops at the checked range, even before any payment
    await t.cutIn.write.check([0n, 25n]);
    await t.fund(CLIENT);
    await t.pay(CLIENT, 10_000n * USD);
    await t.cutIn.write.claimBatch([0n, 0n, 8n]);
    assert.deepEqual(await Promise.all([1, 2, 3, 4].map((i) => t.balance(i))), [400n * USD, 0n, 0n, 0n]);
  });

  void it('limits: check stops at 25 and claimBatch at 8, whatever the caller asks for', async () => {
    const t = await setup();
    const huge = 2n ** 256n - 1n;
    for (let i = 0; i < 27; i++) await t.introduce(i === 8 ? 2 : 1, i === 8 ? 'acme.com' : `company${i}.com`);
    await t.join(CLIENT, 'acme.com');
    const checked = async () => (await t.cutIn.read.clientInfo([0n]))[4];
    await t.cutIn.write.check([0n, 26n]);
    assert.equal(await checked(), 25n);
    await t.cutIn.write.check([0n, huge]);
    assert.equal(await checked(), 27n);
    await t.fund(CLIENT);
    await t.pay(CLIENT, 10_000n * USD);

    const paidOut = async (from: bigint, max: bigint) =>
      (await t.events(await t.cutIn.write.claimBatch([0n, from, max]))).map(
        (e) => (e.args as { introduction: bigint }).introduction,
      );
    assert.deepEqual(await paidOut(0n, 8n), [0n, 1n, 2n, 3n, 4n, 5n, 6n, 7n]);
    assert.deepEqual(await paidOut(0n, 9n), [0n, 1n, 2n, 3n, 4n, 5n, 6n, 7n]);
    assert.equal(await t.balance(2), 0n); // the winner is number 8, just outside
    assert.equal((await paidOut(8n, huge)).length, 8);
    assert.equal(await t.balance(2), 400n * USD);
  });

  void it('two clients stay separate, even with the same winner', async () => {
    const t = await setup();
    await t.introduce(1, 'acme.com');
    await t.introduce(1, 'globex.com');
    await t.join(CLIENT, 'acme.com');
    await t.join(CLIENT2, 'globex.com');
    await t.fund(CLIENT);
    await t.fund(CLIENT2);
    for (const k of [0n, 1n]) await t.cutIn.write.check([k, 25n]);
    await t.pay(CLIENT, 1_000n * USD);
    await t.pay(CLIENT2, 2_000n * USD);
    await t.cutIn.write.claim([0n, 1n]); // wrong pair: zero
    assert.equal(await t.balance(1), 0n);
    await t.cutIn.write.claim([0n, 0n]);
    assert.equal(await t.balance(1), 40n * USD);
    await t.cutIn.write.claim([1n, 1n]);
    assert.equal(await t.balance(1), 120n * USD);
  });

  void it('a wallet blocked by the token stops its batch, but others can still be paid', async () => {
    const t = await paid();
    await t.token.write.setBlocked([t.address(1), true]);
    await assert.rejects(t.cutIn.write.claimBatch([0n, 0n, 8n]), /blocked/);
    await t.cutIn.write.claimBatch([0n, 1n, 8n]);
    assert.equal(await t.balance(2), 400n * USD);
  });

  void it('reentrancy: a deposit cannot be refunded twice from inside the refund', async () => {
    const t = await setup();
    const thief = await t.viem.deployContract('ReentrantIntroducer', [t.cutIn.address]);
    const { handle, proof } = await t.sealId('acme.com', thief.address);
    await thief.write.introduce([handle, proof], { value: DEPOSIT });
    await t.introduce(1, 'acme.com'); // an honest deposit the thief would like
    await t.networkHelpers.time.increase(Number(LIFETIME) + 1);
    await thief.write.refund([0n]);
    assert.deepEqual([await thief.read.tried(), await thief.read.secondRefundWorked()], [true, false]);
    assert.equal(await t.pub.getBalance({ address: t.cutIn.address }), DEPOSIT);
  });
});
