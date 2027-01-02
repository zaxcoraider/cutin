# Demo copy of CutIn on BNB Smart Chain testnet

The website's demo uses this copy, so visitors never slow down the main contract. Chain 97, test money, pretend people.

- **Contract:** [0x3271A2D3b5e4b0B3b6E3B655700C998489Eb4921](https://testnet.bscscan.com/address/0x3271A2D3b5e4b0B3b6E3B655700C998489Eb4921)
- **Source code:** verified on [BscScan](https://testnet.bscscan.com/address/0x3271A2D3b5e4b0B3b6E3B655700C998489Eb4921#code) and on [Sourcify, exact match](https://sourcify.dev/server/repo-ui/97/0x3271A2D3b5e4b0B3b6E3B655700C998489Eb4921). Same `CutIn.sol` as the main contract.
- **Settings:** fee 4%, cashback 1%, deposit 0.001 test BNB, 1 active introduction per wallet, 1-hour lifetime
- **Own identity signer and firm wallet**, separate from the main contract
- **Data:** [`demo-run.json`](demo-run.json) (the story, for the recorded demo) and [`bsc-testnet-demo.json`](deployments/bsc-testnet-demo.json) (everything)

The first version of the contract had a bug: whoever sealed a name first got the fee. Its records are kept in [`docs/deployments/first-version`](deployments/first-version). [What happened, and how we fixed it](DETAILS.md#the-bug-we-found-and-how-we-fixed-it).

## The story

Ben guessed Harbor Studio and sealed it first. Then Ana, who really introduced it, sealed it too. Harbor Studio joined, named Ana and paid $10,000. One `claimBatch` paid Ana and Ben together.

| Value           | Read by                | Expected | Got    |
| --------------- | ---------------------- | -------- | ------ |
| payment         | client (Harbor Studio) | $10000   | $10000 |
| Ana fee         | Ana                    | $400     | $400   |
| Ben fee         | Ben                    | $0       | $0     |
| client cashback | client (Harbor Studio) | $100     | $100   |
| firm share      | demo firm              | $9500    | $9500  |

## Gas on testnet

Measured on this contract. The demo's fixed limits in [`server/demo.ts`](../server/demo.ts) are at least 20% higher.

| Call                                      | Gas                    |
| ----------------------------------------- | ---------------------- |
| `join`                                    | 772,708 to 829,576     |
| `check` of 2 introductions                | 507,451                |
| `check` of 10 introductions               | 1,993,607              |
| `pay`                                     | 931,242 to 998,404     |
| `claimBatch` of 8, eight different owners | 3,176,645 to 3,379,857 |

A full load test and the expiry test also passed on this contract (January 2, 2027):

- **25 names compared in one transaction:** 4,763,052 gas, [0x0780e05b…](https://testnet.bscscan.com/tx/0x0780e05b86a946e932fbef4cbd8e9d85d5fa03750e2cd8ec5ecb4d65659f1353). Everybody on the list was then paid out, and the introducer whom the client named opened $400.
- **Expiry after one hour:** a client who joined later skipped all 25 expired names, [0x3782f60c…](https://testnet.bscscan.com/tx/0x3782f60c0dbafc5f405c0017dfc79f2a0c9c52116ef4a6fa954f6aed72f02a8e). Claiming a skipped name was refused.
- **Deposits:** 27 of 27 refunds worked after the names expired.

## How long users wait

From sending the transaction until the right person can open the result. Encrypting before `pay` is extra.

| Action       | Run 1  | Run 2  | Run 3  |
| ------------ | ------ | ------ | ------ |
| `pay`        | 16.6 s | 13.6 s | 15.3 s |
| `claimBatch` | 12.6 s | 14.5 s | 11.5 s |

About 2 to 3 s of this is the transaction. The rest is Zama computing and decrypting the result.

## All transactions

23 transactions, 12,186,319 gas.

| Step                                           | Sent by                | Gas       | Transaction                                                                                                      |
| ---------------------------------------------- | ---------------------- | --------- | ---------------------------------------------------------------------------------------------------------------- |
| deploy the demo copy                           | deployer               | 3,111,742 | [0x2f56eeb4…](https://testnet.bscscan.com/tx/0x2f56eeb44d8b6d35021063c11d148a0382adde597e23da732ce4d1a04052db04) |
| fund demo firm                                 | deployer               | 21,000    | [0x0fa96335…](https://testnet.bscscan.com/tx/0x0fa96335d443204699a55556f271a157407c9f02aaf621211a1807736f0a131c) |
| fund Ana                                       | deployer               | 21,000    | [0x02f24222…](https://testnet.bscscan.com/tx/0x02f242223acb81cfce5ff55f1b9c75811494749cf7e88e403dfb78f196b6a801) |
| fund Ben                                       | deployer               | 21,000    | [0x28d0d645…](https://testnet.bscscan.com/tx/0x28d0d645cac0e16c259270bb391fc084927c24a98c54609bceb8858fdf567211) |
| fund client (Harbor Studio)                    | deployer               | 21,000    | [0x878f4e4c…](https://testnet.bscscan.com/tx/0x878f4e4c887cf2c2b49234e4839370d31be289592b64ab20793d5c253a5b799e) |
| fund client (load test)                        | deployer               | 21,000    | [0xd1b28a58…](https://testnet.bscscan.com/tx/0xd1b28a5876cd6c98fc7a2067361efa22e3b074c97f31a6bc5787042e037cf4af) |
| fund client (after one hour)                   | deployer               | 21,000    | [0xd88973ea…](https://testnet.bscscan.com/tx/0xd88973ea421b2d688a7413b332af9bfcb5e106e75a8b68ca1261248fa195d74f) |
| mint test USDC: client (Harbor Studio)         | client (Harbor Studio) | 52,587    | [0xd6a6c186…](https://testnet.bscscan.com/tx/0xd6a6c186a9e2a424e36736f0aa2a0e0d35ea8d86f85244d1b921154026a3eae5) |
| approve the wrapper: client (Harbor Studio)    | client (Harbor Studio) | 46,904    | [0xc0b772c0…](https://testnet.bscscan.com/tx/0xc0b772c0604dc5a8df9563a0472a15d87e0ac9f8a988d5e45a54e2b74ea076db) |
| wrap: client (Harbor Studio)                   | client (Harbor Studio) | 349,572   | [0x5e29fb58…](https://testnet.bscscan.com/tx/0x5e29fb586d2673b1dce493292d55c90c309a05cff0a6a63e801450498d6d7214) |
| allow CutIn for 1 hour: client (Harbor Studio) | client (Harbor Studio) | 51,210    | [0x6f437d63…](https://testnet.bscscan.com/tx/0x6f437d63e2d65a0bdd2be88048c1c557b7f98951e8beef3758dc23b629e6ab95) |
| Ben seals Harbor Studio                        | Ben                    | 347,166   | [0xd5aad62a…](https://testnet.bscscan.com/tx/0xd5aad62a7094d66090e583162a2977f6f20a4e36dde8fd21c4e6eeed62db770e) |
| Ana seals Harbor Studio                        | Ana                    | 330,042   | [0x329316a4…](https://testnet.bscscan.com/tx/0x329316a46c8cb83f38203ca7e18c68e16476b413ecef4bef0402836ef528db2b) |
| Harbor Studio joins                            | client (Harbor Studio) | 829,576   | [0x8e7772e9…](https://testnet.bscscan.com/tx/0x8e7772e96553a195409e465f750b94265f9c337fafcd324a7b2def4269452876) |
| compare the names                              | deployer               | 507,451   | [0xab29f41b…](https://testnet.bscscan.com/tx/0xab29f41b5e7210e122866a50a2456aadc793cd885c746f1bdc5c78b3bb29996e) |
| Harbor Studio pays $10,000                     | client (Harbor Studio) | 998,404   | [0x3f89bad1…](https://testnet.bscscan.com/tx/0x3f89bad157a988a1dcb2501f4892480b2277b3ecf99d15eb6a69ef0df35b56cc) |
| one claimBatch pays Ana and Ben                | deployer               | 874,669   | [0x397bfdcd…](https://testnet.bscscan.com/tx/0x397bfdcd28422dfa28cac901ec859ba53013bd5354b79ace1032cd37a55c1629) |
| claim cashback                                 | deployer               | 477,347   | [0x3da429b4…](https://testnet.bscscan.com/tx/0x3da429b4f75494abc10df659927acac471d584f384282c1b3c4e7cd384f09d40) |
| firm withdraws                                 | demo firm              | 471,819   | [0xb3cb35da…](https://testnet.bscscan.com/tx/0xb3cb35dac8815118c085621e7fdd3ea03c5d1b4a1568df16dd7b61b8f9f38525) |
| timing payment 2                               | client (Harbor Studio) | 931,246   | [0x1d90b82b…](https://testnet.bscscan.com/tx/0x1d90b82bb7eb7e0f1032a3753da56d0eb46bd0c3aef0ec0b42f0268c0851a4f9) |
| timing claimBatch 2                            | deployer               | 874,669   | [0x76133f47…](https://testnet.bscscan.com/tx/0x76133f4719c85a5dcd9ea0c3dcf848962ab3b2f93714da8e93e564b40dc830ce) |
| timing payment 3                               | client (Harbor Studio) | 931,246   | [0xa0152465…](https://testnet.bscscan.com/tx/0xa015246583588524a36b8f344cb7a55462706979bdf7e353c76d279970317914) |
| timing claimBatch 3                            | deployer               | 874,669   | [0xfb4bf6d9…](https://testnet.bscscan.com/tx/0xfb4bf6d9d8dac5b1e54130e4dfb61f5b47c17f09d2d3ddc51629d08b5b590660) |
