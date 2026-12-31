import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { zeroHash } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

import { GAS_GIFT, type HelperConfig, createHelper } from '../server/helper.js';
import { memoryLimiter } from '../server/limits.js';
import { USD, setup } from '../test-support/cutin.js';
import { setupHelper } from '../test-support/helper.js';

const newWallet = () => privateKeyToAccount(generatePrivateKey()).address;
const prepare = async (change: Partial<HelperConfig> = {}, dollars = 100_000n * USD) => {
  const s = await setup();
  const config = await setupHelper(s, dollars);
  const help = createHelper({ ...config, ...change });
  const ask = async (body: unknown, method = 'POST') => {
    const res = await help(
      new Request('https://cutin.example/api/wallet/help', {
        method,
        ...(method === 'POST' && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
      }),
    );
    return { status: res.status, ...((await res.json()) as { hash?: string; error?: string }) };
  };
  return { ...s, config, ask };
};

void describe('test money for new visitors', () => {
  void it('sends test BNB to an empty wallet, and not to one that has enough', async () => {
    const { ask, pub } = await prepare();
    const wallet = newWallet();
    assert.ok((await ask({ wallet, kind: 'gas' })).hash);
    assert.equal(await pub.getBalance({ address: wallet }), GAS_GIFT);
    assert.equal((await ask({ wallet, kind: 'gas' })).error, 'ALREADY');
    assert.equal(await pub.getBalance({ address: wallet }), GAS_GIFT);
  });

  void it('sends test dollars once per wallet', async () => {
    const { ask, token } = await prepare();
    const wallet = newWallet();
    assert.ok((await ask({ wallet, kind: 'money' })).hash);
    const balance = await token.read.confidentialBalanceOf([wallet]);
    assert.notEqual(balance, zeroHash);
    assert.equal((await ask({ wallet, kind: 'money' })).error, 'ALREADY');
    assert.equal(await token.read.confidentialBalanceOf([wallet]), balance);
  });

  void it('serves five visitors at the same time', async () => {
    const { ask, pub } = await prepare();
    const wallets = Array.from({ length: 5 }, newWallet);
    const answers = await Promise.all(wallets.map((wallet) => ask({ wallet, kind: 'gas' })));
    assert.deepEqual(
      answers.map((a) => a.error),
      wallets.map(() => undefined),
    );
    for (const address of wallets) assert.equal(await pub.getBalance({ address }), GAS_GIFT);
  });

  void it('says so when it is empty', async () => {
    const { ask, networkHelpers, config, pub } = await prepare();
    await networkHelpers.setBalance(config.helper.address, GAS_GIFT);
    const wallet = newWallet();
    assert.equal((await ask({ wallet, kind: 'gas' })).error, 'EMPTY');
    assert.equal(await pub.getBalance({ address: wallet }), 0n);
  });

  void it('refuses bad requests, a wrong chain and an expensive network', async () => {
    const { ask, config } = await prepare();
    const wallet = newWallet();
    for (const body of ['{', 'null', { kind: 'gas' }, { wallet: '0x12', kind: 'gas' }, { wallet, kind: 'all' }])
      assert.equal((await ask(body)).status, 400);
    assert.equal((await ask('x'.repeat(600))).status, 400);
    assert.equal((await ask(null, 'GET')).status, 400);
    const post = () => ({ method: 'POST', body: JSON.stringify({ wallet, kind: 'gas' }) });
    for (const change of [{ chainId: 56 }, { maxGasPrice: 1n }]) {
      const res = await createHelper({ ...config, ...change })(new Request('https://cutin.example/', post()));
      assert.equal(res.status, 503);
    }
  });

  void it('limits one visitor to 12 requests an hour', async () => {
    const { ask } = await prepare({ limiter: memoryLimiter() });
    const answers = [];
    for (let i = 0; i < 13; i++) answers.push((await ask({ wallet: newWallet(), kind: 'none' })).error);
    assert.equal(answers.at(11), 'BAD_REQUEST');
    assert.equal(answers.at(12), 'TOO_MANY_REQUESTS');
  });
});
