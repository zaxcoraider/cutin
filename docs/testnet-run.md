# Real run on BNB Smart Chain testnet

One full CutIn flow with real Zama encryption, on chain 97. Test money only. Started 2026-12-31 07:12 UTC.

- **Contract:** [0xc263844F0B4E102Ae4f01E3877dFB2C1e6FFEFfa](https://testnet.bscscan.com/address/0xc263844F0B4E102Ae4f01E3877dFB2C1e6FFEFfa)
- **Source code:** [verified on Sourcify, exact match](https://sourcify.dev/server/repo-ui/97/0xc263844F0B4E102Ae4f01E3877dFB2C1e6FFEFfa). It was not submitted to BscScan, which needs an API key.
- **Token:** Zama's [cUSDCMock](https://testnet.bscscan.com/address/0xbD875FBC6048461f703691793049Da082CeF9e78)
- **Settings:** fee 4%, cashback 1%, deposit 0.001 test BNB, 10 active introductions per wallet, 90-day lifetime
- **Total:** 24 transactions, 10,169,582 gas, 0.001017 test BNB in gas

## What happened

Introducer A sealed the right company and introducer B a wrong one. The client joined with a signed identity. Its second wallet paid $1,000. Then it tried to pay $5,000 with only $500 left.

## What each person decrypted

| Value                               | Read by              | Expected | Got   | Time  |
| ----------------------------------- | -------------------- | -------- | ----- | ----- |
| payment that really moved           | client second wallet | $1000    | $1000 | 5.1 s |
| fee received (4%)                   | introducer A (right) | $40      | $40   | 4.7 s |
| fee received (none)                 | introducer B (wrong) | $0       | $0    | 3.0 s |
| cashback received (1%)              | client               | $10      | $10   | 3.0 s |
| firm share received (95%)           | firm                 | $950     | $950  | 2.9 s |
| token balance of introducer A       | introducer A (right) | $40      | $40   | 3.4 s |
| token balance of introducer B       | introducer B (wrong) | $0       | $0    | 3.0 s |
| too large: amount that moved        | client second wallet | $0       | $0    | 4.4 s |
| too large: payer balance unchanged  | client second wallet | $500     | $500  | 4.1 s |
| too large: new fee for introducer A | introducer A (right) | $0       | $0    | 3.5 s |
| too large: unpaid cashback          | client               | $0       | $0    | 3.4 s |
| too large: unpaid firm share        | firm                 | $0       | $0    | 3.0 s |

Decryption took 2.9 to 5.1 seconds, with a median of 3.4 seconds. All worked on the first try. The clock starts when the script asks, a few transactions after the value was created, so this is not the wait straight after a transaction.

## Who was refused

introducer B (wrong), firm, client, deployer each tried to decrypt introducer A's fee. All 4 got `NotEntitledError` from Zama's SDK. Zama's on-chain access list agrees: of the seven wallets, only introducer A has access, and the value is not public.

## Winner and loser claims look the same

|                               | Gas     | Events                              |
| ----------------------------- | ------- | ----------------------------------- |
| Claim for introducer A (won)  | 515,800 | 20                                  |
| Claim for introducer B (lost) | 515,812 | 20, the same ones in the same order |

The 12 gas difference comes from the introduction number in the call (0 or 1), not from the result.

## Payment larger than the balance

The transaction succeeded but moved $0. The payer still had $500, and no fee, cashback or firm share was credited.

## Encryption times

| Input                     | Time   |
| ------------------------- | ------ |
| introduce (right company) | 18.0 s |
| introduce (wrong company) | 5.6 s  |
| join                      | 5.6 s  |
| pay $1,000                | 6.2 s  |
| pay $5,000 with only $500 | 3.0 s  |

The first one was slower, probably because it also downloads Zama's public keys. We did not measure that part separately.

## Every transaction

| #   | Step                                   | Gas       | Link                                                                                                             |
| --- | -------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------- |
| 1   | deploy CutIn                           | 2,858,042 | [0x3c328eb5…](https://testnet.bscscan.com/tx/0x3c328eb55a3c4e71c1af03ca783f385bdb27b781285d0ccdc241a560311c913f) |
| 2   | fund firm                              | 21,000    | [0xb3fd54e8…](https://testnet.bscscan.com/tx/0xb3fd54e8b784bc61eb52298c7230fda356960df2d88ed4740365478610a16ade) |
| 3   | fund introducer A (right)              | 21,000    | [0xc1a4f89d…](https://testnet.bscscan.com/tx/0xc1a4f89d5b7cf7bdebfa5412bb75d130c0e5f9c7ca2e2ed686c0e17b7f905b27) |
| 4   | fund introducer B (wrong)              | 21,000    | [0x72e12aa7…](https://testnet.bscscan.com/tx/0x72e12aa737af7ee246beab011ca3c60cc19fa8879b461f77009a1e1a1c4497c9) |
| 5   | fund client                            | 21,000    | [0x6377e910…](https://testnet.bscscan.com/tx/0x6377e91047aff8980628584619523d6bf791c13485829ed4f3e39afd66464cca) |
| 6   | fund client second wallet              | 21,000    | [0x1fe85080…](https://testnet.bscscan.com/tx/0x1fe8508005130ffb8f85cdf50dc9dc1c53a832bef35e4393956fb60c2faa87f1) |
| 7   | introduce (right company)              | 347,188   | [0xfae820e0…](https://testnet.bscscan.com/tx/0xfae820e0662a7da548fd2f5a4f4524e53ad81863bccda6e79271bbe6c429d830) |
| 8   | introduce (wrong company)              | 330,088   | [0x5aa9995a…](https://testnet.bscscan.com/tx/0x5aa9995a9dfc2b5b66eb36868fbc7053d3dd29cc5a14b9e4e0aae3fa225b0405) |
| 9   | join                                   | 610,826   | [0xfdc0aba7…](https://testnet.bscscan.com/tx/0xfdc0aba7f1dba9d57d953ae2e4963dbd102747ca33ae802e79575c7d95e5fb69) |
| 10  | check                                  | 379,291   | [0x1f4749a7…](https://testnet.bscscan.com/tx/0x1f4749a7116d0b03f3afd9f90b74a020abf5fb6b983041886bb88eecca3b054a) |
| 11  | linkWallet                             | 54,501    | [0x82a45708…](https://testnet.bscscan.com/tx/0x82a4570887bb77184380cbc8251ebc79031d6f3190bb504a02df10b1c570a438) |
| 12  | acceptLink                             | 45,992    | [0x5dd6a614…](https://testnet.bscscan.com/tx/0x5dd6a61432c61db02f33e72de2daaf47ccd5396b069bbfcac3b9cb6fc5a80b82) |
| 13  | mint test USDC                         | 52,575    | [0xe3995924…](https://testnet.bscscan.com/tx/0xe3995924eccdb7b6072c027147d100f804110e76657cad4fa47599afabe4ba42) |
| 14  | approve the wrapper                    | 46,892    | [0x99b93721…](https://testnet.bscscan.com/tx/0x99b93721ccff86565a235d9135bc8e5897d3a075e585556bb7d344f9cdfa1e45) |
| 15  | wrap into cUSDCMock                    | 374,961   | [0xb5f797f6…](https://testnet.bscscan.com/tx/0xb5f797f62067d02b4426f94802cd4b34e65ce373922a5ed6ec7c8e54b6892ad6) |
| 16  | allow CutIn to move cUSDCMock (1 hour) | 51,210    | [0xa845d5f9…](https://testnet.bscscan.com/tx/0xa845d5f90d4b08b70f67e929390dc565f5b21279ce533ede0081b0a5e5536b8e) |
| 17  | pay $1,000                             | 973,959   | [0x365b2b8b…](https://testnet.bscscan.com/tx/0x365b2b8b722538d3ea1de13e09ec1a242d54a933a042bfc12945452397f9cc4b) |
| 18  | claim for introducer B (wrong)         | 515,812   | [0x8006b651…](https://testnet.bscscan.com/tx/0x8006b6516e5ea54558ddaed3e9077b1edf9ec11293c6f209b7edf30cc039dba8) |
| 19  | claim for introducer A (right)         | 515,800   | [0x03e79e6a…](https://testnet.bscscan.com/tx/0x03e79e6acfd848e4a5248cb4b0933e165f219a97144e5307ba5bffcaf73b8f22) |
| 20  | claim cashback                         | 502,740   | [0xc1a22f31…](https://testnet.bscscan.com/tx/0xc1a22f313a364ca58fed129b58aa1e61705a0dd6021d064d4ad75f6afc1ab804) |
| 21  | firm withdraws                         | 497,206   | [0x83e10259…](https://testnet.bscscan.com/tx/0x83e102594554a2706758946cf9af6a3a08aa2447af107ad3ea3cb6852facd055) |
| 22  | pay $5,000 with only $500              | 926,689   | [0xc75a9d09…](https://testnet.bscscan.com/tx/0xc75a9d09f50622423c590816caff7eab23aaccccacf6d50fcebe043d29cbc80e) |
| 23  | claim again for introducer B           | 490,411   | [0xaa6c9028…](https://testnet.bscscan.com/tx/0xaa6c902899dabb72a7705d2bdf4da02be318b99b32c0897f499c79741755f004) |
| 24  | claim again for introducer A           | 490,399   | [0xab3a5e32…](https://testnet.bscscan.com/tx/0xab3a5e3296b871bf264b143f2cdfe1ae284c262181354727f28db8d3132db7d3) |

## What went wrong, and what is not proven

- **Four checks were first reported as failed.** The outsiders had been refused correctly, but the script did not recognise the wording of the error. The script was fixed and only those four checks were repeated. No transaction was repeated.
- **The script did not exit by itself** after the first run, because the SDK keeps worker threads alive. Fixed.
- One script played every person, and one test wallet played the identity server. No email was checked.
- The company tag used a throwaway secret, so it cannot be recreated later.
- Only two introductions were checked. Full batches (25 checks, 8 claims) and expiry were tested only in the local simulator.
- HCU was not measured on testnet. The figures come from the simulator.
- Not audited.
