import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type Hex, slice } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

import { markOf, privateKeyOf, privateWalletMessage } from '../shared/private-wallet.js';

const signed = async (key: Hex) => {
  const owner = privateKeyToAccount(key);
  return { owner: owner.address, signature: await owner.signTypedData(privateWalletMessage(owner.address)) };
};

void describe('private wallet from a signature', () => {
  void it('never changes for a known wallet', async () => {
    // A public example key. If this fails, people would lose sight of the money in their private wallets.
    const { owner, signature } = await signed(`0x${'11'.repeat(32)}`);
    const key = await privateKeyOf(owner, signature);
    assert.ok(key);
    assert.equal(privateKeyToAccount(key).address, '0x0A12a540f2fB47E89eef9756af3c6b13DeD322F2');
  });

  void it('is the same every time and different for every wallet', async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 25; i++) {
      const own = generatePrivateKey();
      const [a, b] = [await signed(own), await signed(own)];
      const key = await privateKeyOf(a.owner, a.signature);
      assert.ok(key);
      assert.equal(key, await privateKeyOf(b.owner, b.signature));
      assert.notEqual(key, own);
      seen.add(key);
    }
    assert.equal(seen.size, 25);
  });

  void it('does not depend on how the address or the last byte is written', async () => {
    const { owner, signature } = await signed(generatePrivateKey());
    const last = Number.parseInt(signature.slice(-2), 16);
    const other = `${signature.slice(0, -2)}0${String(last - 27)}` as Hex;
    const key = await privateKeyOf(owner, signature);
    assert.ok(key);
    assert.equal(await privateKeyOf(owner.toLowerCase() as Hex, other), key);
  });

  void it("refuses another wallet's signature and other kinds of signatures", async () => {
    const [a, b] = [await signed(generatePrivateKey()), await signed(generatePrivateKey())];
    assert.equal(await privateKeyOf(a.owner, b.signature), undefined);
    assert.equal(await privateKeyOf(a.owner, slice(a.signature, 0, 64)), undefined);
    assert.equal(await privateKeyOf(a.owner, `${a.signature}00`), undefined);
    assert.equal(await privateKeyOf(a.owner, `0x${'00'.repeat(65)}`), undefined);
  });

  void it('marks a pair without showing either address', () => {
    const [a, b] = [
      privateKeyToAccount(generatePrivateKey()).address,
      privateKeyToAccount(generatePrivateKey()).address,
    ];
    assert.equal(markOf(a, b), markOf(a.toLowerCase() as Hex, b));
    assert.notEqual(markOf(a, b), markOf(b, a));
    assert.equal(markOf(a, b).length, 18);
  });
});
