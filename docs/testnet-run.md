# Real run on BNB Smart Chain testnet

One full CutIn flow with real Zama encryption, on chain 97. Test money only. Started 2027-01-01 14:42 UTC.

- **Contract:** [0xadf666B534e7f392341556b4C0C6EF2DC151E1e2](https://testnet.bscscan.com/address/0xadf666B534e7f392341556b4C0C6EF2DC151E1e2)
- **Source code:** verified on [BscScan](https://testnet.bscscan.com/address/0xadf666B534e7f392341556b4C0C6EF2DC151E1e2#code) and on [Sourcify, exact match](https://sourcify.dev/server/repo-ui/97/0xadf666B534e7f392341556b4C0C6EF2DC151E1e2).
- **Token:** Zama's [cUSDCMock](https://testnet.bscscan.com/address/0xbD875FBC6048461f703691793049Da082CeF9e78)
- **Settings:** fee 4%, cashback 1%, deposit 0.001 test BNB, 10 active introductions per wallet, 14-day lifetime
- **Total:** 23 transactions, 10,955,142 gas, 0.001096 test BNB in gas

The first version of the contract had a bug: whoever sealed a name first got the fee. Its records are kept in [`docs/deployments/first-version`](deployments/first-version). [What happened, and how we fixed it](DETAILS.md#the-bug-we-found-and-how-we-fixed-it).

## What happened

Introducer B guessed the right company and sealed it **first**. Then the real introducer, A, sealed the same company. The client joined with a signed identity and named A, encrypted. Its second wallet paid $1,000. Then it tried to pay $5,000, more than it had. B got $0 and A got $40.

## What each person decrypted

| Value                               | Read by                | Expected | Got   | Time  |
| ----------------------------------- | ---------------------- | -------- | ----- | ----- |
| payment that really moved           | client second wallet   | $1000    | $1000 | 4.1 s |
| fee received (4%)                   | introducer A (named)   | $40      | $40   | 2.9 s |
| fee received (none)                 | introducer B (guesser) | $0       | $0    | 2.8 s |
| cashback received (1%)              | client                 | $10      | $10   | 2.8 s |
| firm share received (95%)           | firm                   | $950     | $950  | 2.9 s |
| token balance of introducer B       | introducer B (guesser) | $0       | $0    | 2.9 s |
| too large: amount that moved        | client second wallet   | $0       | $0    | 5.2 s |
| too large: new fee for introducer A | introducer A (named)   | $0       | $0    | 3.3 s |
| too large: unpaid cashback          | client                 | $0       | $0    | 3.2 s |
| too large: unpaid firm share        | firm                   | $0       | $0    | 2.8 s |
| token balance of introducer A       | introducer A (named)   | $80      | $80   | 3.5 s |
| too large: payer balance unchanged  | client second wallet   | $1000    | $1000 | 2.8 s |

Decryption took 2.8 to 5.2 seconds. All worked on the first try. The clock starts when the script asks, a few transactions after the value was created, so this is not the wait straight after a transaction.

Introducer A and the second wallet were used before, in the first version's run, and still had $40 and $500. The script reads those starting amounts from the chain and expects them on top.

## Who was refused

introducer B (guesser), firm, client, deployer each tried to decrypt introducer A's fee. All 4 got `NotEntitledError` from Zama's SDK.

## The claims look the same

|                                                   | Gas     |
| ------------------------------------------------- | ------- |
| Claim for introducer A (named)                    | 490,540 |
| Claim for introducer B (guessed right, not named) | 490,528 |

The 12 gas difference comes from the introduction number in the call (0 or 1), not from the result. [A bigger comparison](same-record.md) covers this.

## Payment larger than the balance

The transaction succeeded but moved $0. The payer's balance stayed the same, and no fee, cashback or firm share was credited.

## Encryption times

| Input                           | Time   |
| ------------------------------- | ------ |
| introduce (the guesser, first)  | 10.6 s |
| introduce (the real introducer) | 5.8 s  |
| join                            | 5.0 s  |
| join: who introduced            | 5.2 s  |
| pay $1,000                      | 5.4 s  |
| pay $5,000 with only $500       | 2.9 s  |

## Every transaction

| #   | Step                                   | Gas       | Link                                                                                                             |
| --- | -------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------- |
| 1   | deploy CutIn                           | 3,111,742 | [0xba11a17c…](https://testnet.bscscan.com/tx/0xba11a17cb5298f3ac90ad70a0ceecbf7672e46be19fce01470b55c95d1ad8ae0) |
| 2   | fund firm                              | 21,000    | [0x2345a8fb…](https://testnet.bscscan.com/tx/0x2345a8fba431f55d1228a8c136325e8c80c2a7b4e6204d059da6072056e90e31) |
| 3   | fund introducer A (named)              | 21,000    | [0xcd5f1cfb…](https://testnet.bscscan.com/tx/0xcd5f1cfb013764e84c46f97102fb7b151656195e8de73daf80ac68794513103e) |
| 4   | fund introducer B (guesser)            | 21,000    | [0xef138788…](https://testnet.bscscan.com/tx/0xef13878889a156bb8b284c0b8a4c73b6cdb2e29b0624e9b63ce21d9da56db58a) |
| 5   | fund client                            | 21,000    | [0x3c825e1f…](https://testnet.bscscan.com/tx/0x3c825e1f8a7c6353be3a11ce0dcda92d851740ca120b6b30c2df5f65d777ffaf) |
| 6   | fund client second wallet              | 21,000    | [0x88c67c10…](https://testnet.bscscan.com/tx/0x88c67c10bbd69118d5461beac92be31aaa20d79caa70a8ad36f3015d9a1ec2d3) |
| 7   | introduce (the guesser, first)         | 347,166   | [0x2caf8785…](https://testnet.bscscan.com/tx/0x2caf8785f31cc4c32dc6a0fb8e8dd1ac83221e9c24d1cf6945e5282e55b5e52e) |
| 8   | introduce (the real introducer)        | 330,066   | [0x996f13b1…](https://testnet.bscscan.com/tx/0x996f13b1b9ea18b86a46a6c639d7ab1f028e33694e8f4518e31813a15633694e) |
| 9   | join                                   | 831,612   | [0xd9523345…](https://testnet.bscscan.com/tx/0xd952334500da5cd138824da2fb67a5707dc9f1a7655af79e61104c5a227731dc) |
| 10  | check                                  | 507,451   | [0x82829e82…](https://testnet.bscscan.com/tx/0x82829e8275adb7d4a6235725ada6afc115754173ceca11782610b0e47125bc64) |
| 11  | linkWallet                             | 54,475    | [0x9e2a99a6…](https://testnet.bscscan.com/tx/0x9e2a99a63d3f66ec7c5b6d52cf8cf01b8b9709990e9eb6185db08ac05acae222) |
| 12  | acceptLink                             | 45,970    | [0xfe2ae28c…](https://testnet.bscscan.com/tx/0xfe2ae28cd14f2823178dc39707841e59c3683e94a0e9e2531d58121f6acf2655) |
| 13  | mint test USDC                         | 52,575    | [0x1e7ce90a…](https://testnet.bscscan.com/tx/0x1e7ce90a0e657da5d8951811740e585308c8062362a07508384e9e6ce1f2a9c8) |
| 14  | approve the wrapper                    | 46,892    | [0xc5eecd9e…](https://testnet.bscscan.com/tx/0xc5eecd9e62abe5caff7fa646343dbd65a99616ab2ceef5162207d68e4593698d) |
| 15  | wrap into cUSDCMock                    | 349,560   | [0x5e0f89d6…](https://testnet.bscscan.com/tx/0x5e0f89d6185a5a412047158e8479f07238c36fef7e3c3c06dde9b18c86989b36) |
| 16  | allow CutIn to move cUSDCMock (1 hour) | 51,210    | [0xf8d05700…](https://testnet.bscscan.com/tx/0xf8d0570089f682d3bdb71e00b42f8131d182a6b9882385211b339a6ccbe0f770) |
| 17  | pay $1,000                             | 998,416   | [0x5e6fbabb…](https://testnet.bscscan.com/tx/0x5e6fbabbaff5e91d4fbed8a87f1bd99623127d90568c1b6bdb03d6a2514fd020) |
| 18  | claim for introducer B (guesser)       | 490,528   | [0x97500e4a…](https://testnet.bscscan.com/tx/0x97500e4a25a4a9f60459e559bfcdd073ce0476dd38c12774969cc673cd9b0a8a) |
| 19  | claim for introducer A (named)         | 490,540   | [0x1fd6a2dc…](https://testnet.bscscan.com/tx/0x1fd6a2dc6a398c37542285c20c30dd279f3fbfa865cc3f15ecc62beec6467208) |
| 20  | claim cashback                         | 477,347   | [0x8e16eab5…](https://testnet.bscscan.com/tx/0x8e16eab5fa26fce4a2ae4464535f68a6a99db830a0676bbde92f262f7acffae0) |
| 21  | firm withdraws                         | 471,815   | [0xb8bbd0ab…](https://testnet.bscscan.com/tx/0xb8bbd0ab72b331bac8b5a6e98ec66e885ea9a6758ae8dca66a370bdf2ab44420) |
| 22  | pay $5,000 with only $500              | 931,234   | [0x1daba2ab…](https://testnet.bscscan.com/tx/0x1daba2ab2004630527cc34d3a87a57a7b16a9c7b4c4378172eae7488940a5591) |
| 23  | pay out everyone                       | 1,261,543 | [0xb51bfe24…](https://testnet.bscscan.com/tx/0xb51bfe246f3a2cf8efef7e04308621aa34eb8f658b49221cdff227ab6b12653e) |

## What is not proven here

- **Two checks were first reported as failed.** The script expected empty wallets, but two still had money from the first version's run. The script now reads the starting amounts from the chain. No transaction was repeated.
- One script played every person, and one test wallet played the identity server.
- The company tag used a throwaway secret, so it cannot be recreated later.
- Only two introductions were compared in this run.
- Not audited.
