import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type Hex, getAddress, parseAbiItem } from 'viem';

import {
  CLIENT,
  CLIENT2,
  DEPOSIT,
  FIRM,
  LIFETIME,
  SERVER,
  START,
  STRANGER,
  USD,
  companyTag,
  setup,
} from '../test-support/cutin.js';

type T = Awaited<ReturnType<typeof setup>>;
const refuse = (t: T, p: Promise<Hex>, error: string) =>
  t.viem.assertions.revertWithCustomError(p, t.cutIn, error as never);

void describe('CutIn: identity, access and failed payments', () => {
  void it('7. low balance: nothing moves and no fee is credited', async () => {
    const t = await setup();
    await t.introduce(1, 'acme.com');
    await t.join(CLIENT, 'acme.com');
    await t.cutIn.write.check([0n, 25n]);

    await assert.rejects(t.pay(CLIENT, USD), /ERC7984UnauthorizedSpender/); // not approved yet
    await t.approve(CLIENT);
    await t.pay(CLIENT, 10_000n * USD); // approved, but the wallet never held any token
    await t.fund(CLIENT);
    const [event] = await t.events(await t.pay(CLIENT, START + 1n)); // one unit too much

    const moved = (event.args as unknown as { amount: Hex }).amount;
    assert.equal(await t.read64(moved, CLIENT), 0n); // the payer can see that nothing moved
    await t.cutIn.write.claim([0n, 0n]);
    assert.equal(await t.balance(1), 0n);
    assert.equal(await t.balance(CLIENT), START);
    assert.equal(await t.read64(await t.cutIn.read.unpaidCashbackOf([0n]), CLIENT), 0n);
    assert.equal(await t.read64(await t.cutIn.read.unpaidFirm(), FIRM), 0n);
    assert.equal(await t.escrow(), 0n);

    await t.pay(CLIENT, START); // exactly the balance works
    await t.cutIn.write.claim([0n, 0n]);
    assert.equal(await t.balance(1), 4_000n * USD);
  });

  void it('8. wrong, expired, altered or reused identity signatures are rejected', async () => {
    const t = await setup();
    const join = async (args: Awaited<ReturnType<T['identity']>>, i = CLIENT) => t.cutIn.write.join(args, t.as(i));
    const acme = (change = {}) => t.identity(CLIENT, 'acme.com', change);

    await refuse(t, join(await acme({ signer: STRANGER })), 'WrongSignature');
    await refuse(t, join(await acme({ chainId: 56 })), 'WrongSignature');
    await refuse(t, join(await acme({ contract: t.token.address })), 'WrongSignature');
    await refuse(t, join(await acme({ expiry: (await t.now()) - 1n })), 'SignatureExpired');

    const good = await acme();
    const other = await t.identity(CLIENT, 'other.com');
    await refuse(t, join([other[0], other[1], good[2], good[3], good[4]]), 'WrongSignature'); // another company's ID
    await refuse(t, join([good[0], good[1], companyTag('other.com'), good[3], good[4]]), 'WrongSignature');
    await refuse(t, join([good[0], good[1], good[2], good[3] + 1n, good[4]]), 'WrongSignature');
    await refuse(t, join([good[0], '0x', good[2], good[3], good[4]]), 'MissingProof');
    await refuse(t, join(good, STRANGER), 'WrongSignature'); // someone else's signature

    await join(good);
    await refuse(t, join(good), 'AlreadyClient');
    await refuse(t, join(good, STRANGER), 'CompanyAlreadyJoined');
  });

  void it('B. a company can join only once, even with a new wallet and a new signature', async () => {
    const t = await setup();
    await t.join(CLIENT, 'acme.com');
    await t.introduce(1, 'acme.com'); // a friend's late introduction
    await refuse(t, t.join(CLIENT2, 'acme.com'), 'CompanyAlreadyJoined');
    await refuse(t, t.join(CLIENT2, '  ACME.COM'), 'CompanyAlreadyJoined');
    assert.equal(await t.cutIn.read.clientCount(), 1n);
    await t.join(CLIENT2, 'other.com');
  });

  void it('9. nobody else can decrypt an introducer result, or any other private value', async () => {
    const t = await setup();
    await t.introduce(1, 'acme.com');
    await t.introduce(2, 'acme.com');
    await t.join(CLIENT, 'acme.com');
    await t.cutIn.write.check([0n, 25n]);
    await t.cutIn.write.linkWallet([t.address(CLIENT2)], t.as(CLIENT));
    await t.cutIn.write.acceptLink([0n], t.as(CLIENT2));
    await t.fund(CLIENT2);
    const [payment] = await t.events(await t.pay(CLIENT2, 10_000n * USD));
    const [claimed] = await t.events(await t.cutIn.write.claim([0n, 0n], t.as(STRANGER)));

    const amountOf = (e: typeof payment) => (e.args as unknown as { amount: Hex }).amount;
    const everyone = [FIRM, 1, 2, SERVER, CLIENT, CLIENT2, STRANGER];
    const onlyReader = async (reader: number, read: (i: number) => Promise<unknown>, expected: unknown) => {
      assert.equal(await read(reader), expected);
      for (const i of everyone) if (i !== reader) await assert.rejects(read(i), /not (authorized|allowed)|allow/i);
    };
    await onlyReader(1, (i) => t.read64(amountOf(claimed), i), 400n * USD);
    await onlyReader(CLIENT2, (i) => t.read64(amountOf(payment), i), 10_000n * USD);
    const cashback = await t.cutIn.read.unpaidCashbackOf([0n]);
    await onlyReader(CLIENT, (i) => t.read64(cashback, i), 100n * USD);
    const firm = await t.cutIn.read.unpaidFirm();
    await onlyReader(FIRM, (i) => t.read64(firm, i), 9_500n * USD);
  });

  void it('9b. no introducer can learn from check() whether a guess matched', async () => {
    const t = await setup();
    await t.introduce(1, 'acme.com'); // a correct guess
    await t.introduce(1, 'other.com'); // a wrong guess
    await t.join(CLIENT, 'acme.com');
    const hash = await t.cutIn.write.check([0n, 25n]);
    const grants = await t.grants(hash);
    assert.ok(grants.length >= 3); // two results and the "no winner yet" flag
    const results = [];
    for (const { account, handle } of grants) {
      assert.equal(account, getAddress(t.cutIn.address)); // only the contract itself gets access
      results.push(await t.fhevm.cleartextDb.readBool({ ebool: handle }));
      for (const i of [FIRM, 1, SERVER, CLIENT, STRANGER])
        await assert.rejects(t.readBool(handle, i), /not (authorized|allowed)|allow/i);
    }
    assert.ok(results.includes(true)); // the matching result really was among the values tried
    assert.ok(!t.cutIn.abi.some((f) => 'name' in f && /won/i.test(f.name)));

    // Claiming before any payment tells the guesser nothing either: both pay an encrypted zero.
    for (const i of [0n, 1n]) {
      const [claimed] = await t.events(await t.cutIn.write.claim([0n, i], t.as(1)));
      assert.equal(await t.read64((claimed.args as unknown as { amount: Hex }).amount, 1), 0n);
    }
  });

  void it('every access grant CutIn ever makes is on the expected list', async () => {
    const t = await setup();
    await t.introduce(1, 'other.com');
    await t.introduce(2, 'acme.com');
    await t.join(CLIENT, 'acme.com');
    await t.cutIn.write.check([0n, 25n]);
    await t.fund(CLIENT);
    const expected = new Set<string>();
    const add = (handle: Hex, i: number) => expected.add(`${handle} ${getAddress(t.address(i))}`);
    const snapshot = async () => {
      add(await t.cutIn.read.unpaidCashbackOf([0n]), CLIENT);
      add(await t.cutIn.read.unpaidFirm(), FIRM);
    };
    await snapshot();
    for (const step of [
      () => t.pay(CLIENT, 1_000n * USD),
      () => t.cutIn.write.claimBatch([0n, 0n, 8n]),
      () => t.cutIn.write.claimCashback([0n]),
      () => t.cutIn.write.firmWithdraw(t.as(FIRM)),
      () => t.pay(CLIENT, 7n),
    ]) {
      await step();
      await snapshot();
    }
    const logs = await t.pub.getLogs({
      event: parseAbiItem('event Allowed(address indexed caller, address indexed account, bytes32 handle)'),
      args: { caller: t.cutIn.address },
      fromBlock: 0n,
    });
    const toOthers = logs.filter((l) => l.args.account !== getAddress(t.cutIn.address));
    assert.ok(logs.length > 20 && toOthers.length >= 6);
    for (const l of toOthers)
      assert.ok(
        expected.has(`${String(l.args.handle)} ${String(l.args.account)}`),
        `unexpected grant to ${String(l.args.account)}`,
      );
  });

  void it('a copied sealed introduction is useless to someone else', async () => {
    const t = await setup();
    const { handle, proof } = await t.sealId('acme.com', t.address(1));
    await assert.rejects(t.cutIn.write.introduce([handle, proof], { ...t.as(2), value: DEPOSIT }));
    await t.cutIn.write.introduce([handle, proof], { ...t.as(1), value: DEPOSIT });
    await refuse(t, t.cutIn.write.introduce([handle, '0x'], { ...t.as(2), value: DEPOSIT }), 'MissingProof');
  });

  void it('deposit, per-wallet limit and constructor settings are enforced', async () => {
    const t = await setup({ maxActive: 2n });
    await refuse(t, t.introduce(1, 'a.com', DEPOSIT - 1n), 'WrongDeposit');
    await refuse(t, t.introduce(1, 'a.com', DEPOSIT + 1n), 'WrongDeposit');
    await t.introduce(1, 'a.com');
    await t.introduce(1, 'b.com');
    await refuse(t, t.introduce(1, 'c.com'), 'TooManyIntroductions');
    await t.introduce(2, 'c.com');
    await t.networkHelpers.time.increase(Number(LIFETIME) + 1);
    await t.cutIn.write.refundDeposit([0n], t.as(1));
    await t.introduce(1, 'c.com'); // the refund frees one place
    await refuse(t, t.introduce(1, 'd.com'), 'TooManyIntroductions');
    await assert.rejects(setup({ feeBps: 9_950n, cashbackBps: 51n }), /BadSettings/);
  });
});
