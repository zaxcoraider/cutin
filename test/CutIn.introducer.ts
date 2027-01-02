// The bug that the first version had, its fix, and attacks on the fix.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type Hex, zeroAddress } from 'viem';

import {
  CASHBACK_BPS,
  CLIENT,
  DEPOSIT,
  FEE_BPS,
  FIRM,
  LIFETIME,
  SERVER,
  STRANGER,
  USD,
  companyTag,
  setup,
} from '../scripts/test-support/cutin.js';

const [GUESSER, ANA] = [3, 4];
type T = Awaited<ReturnType<typeof setup>>;
const payAndShare = async (t: T, dollars = 10_000n) => {
  await t.pay(CLIENT, dollars * USD);
  let calls = 0;
  while ((await t.cutIn.read.payoutOf([0n]))[1] > 0n) {
    await t.cutIn.write.payOut([0n], t.as(STRANGER)); // anyone can
    calls++;
  }
  return calls;
};
const confirmed = async (t: T, introduction: bigint, who: number) =>
  t.readBool(await t.cutIn.read.confirmedOf([0n, introduction]), who);

void describe('CutIn: only the introducer that the client names is paid', () => {
  void it('THE BUG: in the first version, a stranger who guessed first took the fee', async () => {
    const t = await setup();
    const old = await t.viem.deployContract('CutInV1', [
      ...([t.token.address, t.address(FIRM), t.address(SERVER)] as const),
      ...([FEE_BPS, CASHBACK_BPS, DEPOSIT, 10n, LIFETIME] as const),
    ]);
    const seal = async (i: number) => {
      const { handle, proof } = await t.sealId('acme.com', t.address(i), old.address);
      await old.write.introduce([handle, proof], { ...t.as(i), value: DEPOSIT });
    };
    await seal(GUESSER);
    await seal(ANA);
    const { handle, proof } = await t.sealId('acme.com', t.address(CLIENT), old.address);
    const expiry = (await t.now()) + 600n;
    const message = { client: t.address(CLIENT), encryptedId: handle, companyTag: companyTag('acme.com'), expiry };
    const signature = await t.signJoin(message, old.address);
    await old.write.join([handle, proof, message.companyTag, expiry, signature], t.as(CLIENT));
    await old.write.check([0n, 25n]);
    await t.fund(CLIENT);
    await t.token.write.setOperator([old.address, Number((await t.now()) + 3600n)], t.as(CLIENT));
    const e = await t.fhevm.helpers.encryptUint64({
      value: 10_000n * USD,
      contractAddress: old.address,
      userAddress: t.address(CLIENT),
    });
    await old.write.pay([e.externalEuint64, e.inputProof], t.as(CLIENT));
    await old.write.claimBatch([0n, 0n, 8n]);
    assert.deepEqual([await t.balance(GUESSER), await t.balance(ANA)], [400n * USD, 0n]);
  });

  void it('THE FIX: the client names Ana, so the guesser gets nothing', async () => {
    const t = await setup();
    await t.introduce(GUESSER, 'acme.com');
    await t.introduce(ANA, 'acme.com');
    await t.join(CLIENT, 'acme.com', t.address(ANA));
    await t.cutIn.write.check([0n, 25n]);
    assert.deepEqual([await confirmed(t, 0n, GUESSER), await confirmed(t, 1n, ANA)], [false, true]);
    await t.fund(CLIENT);
    await payAndShare(t);
    assert.deepEqual([await t.balance(GUESSER), await t.balance(ANA)], [0n, 400n * USD]);
    assert.equal(await t.balance(CLIENT), 90_100n * USD);
  });

  void it('pays nobody when the client names nobody, or a wallet that never sealed', async () => {
    for (const named of [zeroAddress, `0x${'12'.repeat(20)}` as const]) {
      const t = await setup();
      await t.introduce(GUESSER, 'acme.com');
      await t.introduce(ANA, 'acme.com');
      await t.join(CLIENT, 'acme.com', named);
      await t.cutIn.write.check([0n, 25n]);
      assert.equal(await confirmed(t, 1n, ANA), false);
      await t.fund(CLIENT);
      await payAndShare(t);
      await t.cutIn.write.firmWithdraw(t.as(FIRM));
      assert.deepEqual([await t.balance(ANA), await t.balance(FIRM)], [0n, 10_000n * USD]);
    }
  });

  void it('pays nobody when the named introducer sealed another company, or sealed too late', async () => {
    const t = await setup();
    await t.introduce(ANA, 'other.com');
    await t.join(CLIENT, 'acme.com', t.address(ANA));
    await t.introduce(ANA, 'acme.com');
    await t.cutIn.write.check([0n, 25n]);
    await t.fund(CLIENT);
    await payAndShare(t);
    assert.equal(await t.balance(ANA), 0n);
    await assert.rejects(t.cutIn.write.claim([0n, 1n]), /NotChecked/);
  });

  void it('pays once when the introducer sealed the same company twice', async () => {
    const t = await setup();
    await t.introduce(ANA, 'acme.com');
    await t.introduce(ANA, 'acme.com');
    await t.join(CLIENT, 'acme.com', t.address(ANA));
    await t.cutIn.write.check([0n, 25n]);
    assert.deepEqual([await confirmed(t, 0n, ANA), await confirmed(t, 1n, ANA)], [true, false]);
    await t.fund(CLIENT);
    await payAndShare(t);
    assert.equal(await t.balance(ANA), 400n * USD);
  });

  void it('looks the same from outside, whoever is named', async () => {
    const t = await setup();
    await t.introduce(GUESSER, 'acme.com');
    await t.introduce(ANA, 'acme.com');
    await t.fund(CLIENT);
    await t.networkHelpers.mine();
    const snapshot = await t.networkHelpers.takeSnapshot();
    const runs = [];
    for (const named of [t.address(ANA), t.address(GUESSER), zeroAddress]) {
      const seen: unknown[] = [];
      const look = async (hash: Hex) => {
        const { logs, status } = await t.pub.getTransactionReceipt({ hash });
        const { hcu, depth } = await t.cost(hash);
        seen.push({
          ...{ status, hcu, depth },
          logs: logs.map((l) => `${l.address} ${String(l.topics[0])} ${l.topics.length} ${l.data.length}`),
          steps: await t.trace(hash, [t.cutIn.address, t.token.address]),
        });
      };
      const args = await t.identity(CLIENT, 'acme.com', { introducer: named });
      seen.push(args[3].length); // the size of the encrypted name
      await look(await t.cutIn.write.join(args, t.as(CLIENT)));
      await look(await t.cutIn.write.check([0n, 25n]));
      await look(await t.pay(CLIENT, 10_000n * USD));
      await look(await t.cutIn.write.payOut([0n]));
      runs.push(seen);
      await snapshot.restore();
    }
    assert.deepEqual(runs[1], runs[0]);
    assert.deepEqual(runs[2], runs[0]);
  });
});

void describe('CutIn: payouts that anyone can finish', () => {
  const ready = async (names: number, winner: number) => {
    const t = await setup();
    for (let i = 0; i < names; i++) await t.introduce(1 + (i % 6), i === winner ? 'acme.com' : `c${i}.com`);
    await t.join(CLIENT, 'acme.com', names ? t.address(1 + (winner % 6)) : zeroAddress);
    if (names) await t.cutIn.write.check([0n, 25n]);
    await t.fund(CLIENT);
    return t;
  };

  void it('goes through the whole list in order, then stops, for every payment', async () => {
    const t = await ready(20, 19);
    await assert.rejects(t.cutIn.write.payOut([0n]), /NothingDue/);
    await assert.rejects(t.cutIn.write.payOut([7n]), /UnknownClient/);
    for (const round of [1n, 2n]) {
      assert.equal(await payAndShare(t), 3); // 8, 8, then 4 and the cashback
      assert.equal(await t.balance(2), round * 400n * USD);
      await assert.rejects(t.cutIn.write.payOut([0n]), /NothingDue/);
    }
    assert.equal(await t.balance(CLIENT), 80_200n * USD);
  });

  void it('works with an empty list', async () => {
    const t = await ready(0, 0);
    assert.equal(await payAndShare(t), 1);
    await t.cutIn.write.firmWithdraw(t.as(FIRM));
    assert.equal(await t.balance(FIRM), 10_000n * USD);
  });

  void it('a client that keeps paying cannot keep the last one on the list waiting', async () => {
    const t = await ready(20, 19);
    for (let i = 0; i < 3; i++) {
      await t.pay(CLIENT, 1_000n * USD); // before the list was finished
      await t.cutIn.write.payOut([0n]);
    }
    assert.ok((await t.balance(2)) >= 40n * USD);
    while ((await t.cutIn.read.payoutOf([0n]))[1] > 0n) await t.cutIn.write.payOut([0n]);
    assert.equal(await t.balance(2), 120n * USD);
  });

  void it('a wallet that the token blocks does not stop the others, and can be paid later', async () => {
    const t = await ready(3, 1);
    await t.token.write.setBlocked([t.address(1), true]); // a loser, in front of the winner
    await payAndShare(t);
    assert.equal(await t.balance(2), 400n * USD);
    await t.token.write.setBlocked([t.address(2), true]); // the winner
    const before = await t.escrow();
    await payAndShare(t);
    assert.equal((await t.escrow()) - before, 9_900n * USD); // the firm's share and the fee that is still owed
    await t.token.write.setBlocked([t.address(2), false]);
    await t.cutIn.write.claim([0n, 1n]);
    assert.equal(await t.balance(2), 800n * USD);
  });

  // In these three, the winner is the last of the first eight and a ninth follows. So after the winner nothing else in
  // the call can fail and hide a wrong skip. Without the check in `_payNext`, the paused one fails; the other two
  // passed here even without it, so they show that the trick does not work, not that the check is what stops it.
  const winnerLast = async () => {
    const t = await ready(9, 7);
    await t.pay(CLIENT, 10_000n * USD);
    return t;
  };
  const skipped = async (t: T, hash: Hex) => (await t.events(hash)).some((e) => e.eventName === 'PayoutSkipped');

  void it('a paused token skips nobody', async () => {
    const t = await winnerLast();
    await t.token.write.setPaused([true]);
    await assert.rejects(t.cutIn.write.payOut([0n]));
    assert.deepEqual(await t.cutIn.read.payoutOf([0n]), [0n, 10n]);
    await t.token.write.setPaused([false]);
    await t.cutIn.write.payOut([0n]);
    assert.equal(await t.balance(2), 400n * USD);
  });

  void it('nobody can make it skip a winner by giving too little gas', async () => {
    const t = await winnerLast();
    const snapshot = await t.networkHelpers.takeSnapshot();
    const honest = await t.cost(await t.cutIn.write.payOut([0n], { gas: 15_000_000n }));
    await snapshot.restore();
    const outcomes = { paid: 0, refused: 0 };
    for (let gas = honest.gas + 60_000; gas > honest.gas - 900_000; gas -= 5_000) {
      const again = await t.networkHelpers.takeSnapshot();
      const hash = await t.cutIn.write.payOut([0n], { gas: BigInt(gas) }).catch(() => undefined);
      if (hash) assert.equal(await skipped(t, hash), false, `skipped with ${String(gas)} gas`);
      outcomes[hash ? 'paid' : 'refused']++;
      await again.restore();
    }
    assert.ok(outcomes.paid > 0 && outcomes.refused > 50, JSON.stringify(outcomes));
  });

  void it('nobody can make it skip a winner by using up the computing limit first', async () => {
    const t = await winnerLast();
    const greedy = await t.viem.deployContract('GreedyCaller');
    const outcomes = { paid: 0, refused: 0 };
    for (let times = 0n; times <= 60n; times += 1n) {
      const again = await t.networkHelpers.takeSnapshot();
      const hash = await greedy.write
        .burnThenPayOut([t.cutIn.address, 0n, times], { gas: 16_000_000n })
        .catch(() => undefined);
      if (hash) assert.equal(await skipped(t, hash), false, `skipped after ${String(times)}`);
      outcomes[hash ? 'paid' : 'refused']++;
      await again.restore();
    }
    assert.ok(outcomes.paid > 0 && outcomes.refused > 0, JSON.stringify(outcomes));
  });

  void it('skips expired names when a client joins, without an extra transaction', async () => {
    const t = await setup();
    for (let i = 0; i < 30; i++) await t.introduce(1 + (i % 6), 'junk.com');
    await t.networkHelpers.time.increase(Number(LIFETIME) + 1);
    await t.introduce(ANA, 'acme.com');
    await t.join(CLIENT, 'acme.com');
    const [, , start, upTo] = await t.cutIn.read.clientInfo([0n]);
    assert.deepEqual([start, upTo], [30n, 31n]);
    await t.cutIn.write.check([0n, 25n]);
    await t.fund(CLIENT);
    assert.equal(await payAndShare(t), 1);
    assert.equal(await t.balance(ANA), 400n * USD);
  });
});
