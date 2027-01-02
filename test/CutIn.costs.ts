import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Hex } from 'viem';

import { CLIENT, CLIENT2, FIRM, LIFETIME, USD, setup } from '../scripts/test-support/cutin.js';

const MAX_HCU = 20_000_000; // read from the live BSC testnet HCULimit contract on 2026-12-31
const MAX_DEPTH = 5_000_000;

void describe('CutIn: costs', () => {
  void it('prints HCU, depth and gas for every function', async () => {
    const rows: Record<string, { HCU: number; depth: number; 'depth % of limit': number; gas: number }> = {};
    const t = await setup();
    const measure = async (name: string, hash: Hex) => {
      const c = await t.cost(hash);
      rows[name] = {
        HCU: c.hcu,
        depth: c.depth,
        'depth % of limit': Math.round((c.depth / MAX_DEPTH) * 100),
        gas: c.gas,
      };
    };
    for (let i = 0; i < 25; i++) {
      const hash = await t.introduce(1 + (i % 6), i === 3 ? 'acme.com' : `company${i}.com`);
      if (i === 24) await measure('introduce', hash);
    }
    await measure('join', await t.join(CLIENT, 'acme.com'));
    await measure('linkWallet', await t.cutIn.write.linkWallet([t.address(CLIENT2)], t.as(CLIENT)));
    await measure('cancelLink', await t.cutIn.write.cancelLink([t.address(CLIENT2)], t.as(CLIENT)));
    await t.cutIn.write.linkWallet([t.address(CLIENT2)], t.as(CLIENT));
    await measure('acceptLink', await t.cutIn.write.acceptLink([0n], t.as(CLIENT2)));
    for (const n of [5n, 10n, 25n]) {
      const snapshot = await t.networkHelpers.takeSnapshot();
      await measure(`check(${n})`, await t.cutIn.write.check([0n, n]));
      if (n !== 25n) await snapshot.restore();
    }
    await t.fund(CLIENT);
    await measure('pay (first)', await t.pay(CLIENT, 10_000n * USD));
    await measure('pay (later)', await t.pay(CLIENT, 10_000n * USD));
    await measure('payOut (8 of 25)', await t.cutIn.write.payOut([0n]));
    await t.cutIn.write.payOut([0n]);
    await t.cutIn.write.payOut([0n]);
    await measure('payOut (last one and cashback)', await t.cutIn.write.payOut([0n]));
    await t.pay(CLIENT, 10_000n * USD);
    await measure('claim', await t.cutIn.write.claim([0n, 3n]));
    await measure('claimBatch(8)', await t.cutIn.write.claimBatch([0n, 8n, 8n]));
    await measure('claimCashback', await t.cutIn.write.claimCashback([0n]));
    await measure('firmWithdraw', await t.cutIn.write.firmWithdraw(t.as(FIRM)));
    await t.networkHelpers.time.increase(Number(LIFETIME) + 1);
    await measure('advanceFirstLive(25)', await t.cutIn.write.advanceFirstLive([25n]));
    await measure('refundDeposit', await t.cutIn.write.refundDeposit([0n], t.as(1)));
    console.table(rows);

    assert.ok(rows['pay (first)'].depth < 4_000_000 && rows['pay (later)'].depth < 4_000_000);
    for (const [name, r] of Object.entries(rows)) assert.ok(r.HCU < MAX_HCU && r.depth < MAX_DEPTH, name);
  });
});
