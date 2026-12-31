# Demo copy of CutIn on BNB Smart Chain testnet

The website's demo uses this copy, so visitors never slow down the main contract. Chain 97, test money, pretend people.

- **Contract:** [0xF4EA4fec3425f507f05237a117Ec6ba87A1a2680](https://testnet.bscscan.com/address/0xF4EA4fec3425f507f05237a117Ec6ba87A1a2680)
- **Source code:** [verified on Sourcify, exact match](https://sourcify.dev/server/repo-ui/97/0xF4EA4fec3425f507f05237a117Ec6ba87A1a2680). Same `CutIn.sol` as the main contract.
- **Settings:** fee 4%, cashback 1%, no deposit, 10,000 active introductions per wallet, 1-hour lifetime
- **Own identity signer and firm wallet**, separate from the main contract
- **Data:** [`demo-run.json`](demo-run.json) (the story, for the recorded demo) and [`bsc-testnet-demo.json`](../deployments-public/bsc-testnet-demo.json) (everything)

## The story

Ana sealed Harbor Studio, Ben sealed Pine & Co. Harbor Studio joined and paid $10,000. One `claimBatch` paid Ana and Ben together.

| Value           | Read by                | Expected | Got    |
| --------------- | ---------------------- | -------- | ------ |
| payment         | client (Harbor Studio) | $10000   | $10000 |
| Ana fee         | Ana                    | $400     | $400   |
| Ben fee         | Ben                    | $0       | $0     |
| client cashback | client (Harbor Studio) | $100     | $100   |
| firm share      | demo firm              | $9500    | $9500  |

## Load test

25 more introductions from eight wallets, then a second client.

| Call                                      | Gas on testnet | Result                      |
| ----------------------------------------- | -------------- | --------------------------- |
| `check` of 25 introductions               | 3,225,427      | All 25 compared in one call |
| `pay`                                     | 924,677        | $10,000 moved               |
| `claimBatch` of 8, eight different owners | 3,200,788      | 8 claims in one call        |

The introducer with the matching name received exactly $400 across its claims.

## How long users wait

From sending the transaction until the right person can open the result. Encrypting before `pay` is extra.

| Action       | Run 1  | Run 2  | Run 3  |
| ------------ | ------ | ------ | ------ |
| `pay`        | 14.4 s | 15.0 s | 14.3 s |
| `claimBatch` | 13.0 s | 14.1 s | 14.3 s |

About 3 s of this is the transaction. The rest is Zama computing and decrypting the result. Encryption took 3.0 to 20.7 s over 34 saved samples; the slowest ones probably include downloading Zama's key files, which was not measured separately.

## Expired introductions are skipped

More than one hour after the last introduction, one `advanceFirstLive` call moved past all 27 old introductions (113,845 gas). Ana then sealed one fresh name and a third client joined. That client had to check only 1 introduction, not 28 (238,459 gas). Claiming a skipped introduction for that client is refused with `NotChecked` (tested as a simulated call, not a sent transaction).

## Problems

- **Zama key download timed out once.** Four copies of the SDK were downloading the key files at the same time. Nothing had been sent. The script now shares one copy and retries once.
- **The public RPC dropped one request** while sending the last small `claimBatch`. The wallet's transaction count showed it never arrived, so it was sent again. The website needs a backup RPC.
- **The public RPC once returned old data** right after a transaction: it said 27 of 28 names were checked. The transaction's own event and the state at its block both said 28 of 28. The script now reads at the transaction's block, and the website must do the same.
- **The first try of the expiry test did not start**, because the computer could not look up the RPC's address. Nothing was sent.

## All transactions

64 transactions, 36,552,472 gas, 0.003655 test BNB in gas.

| Step                                           | Sent by                 | Gas       | Transaction                                                                                                      |
| ---------------------------------------------- | ----------------------- | --------- | ---------------------------------------------------------------------------------------------------------------- |
| deploy the demo copy                           | deployer                | 2,857,982 | [0x4a970831…](https://testnet.bscscan.com/tx/0x4a970831ce04f9d1f680f82e4c2aa8194d1e1df555d7e6b282294a87a79ba9bc) |
| fund demo firm                                 | deployer                | 21,000    | [0x9fe4ae02…](https://testnet.bscscan.com/tx/0x9fe4ae02f97fc7bdc8cf41428a54b3899252d48dce62619ce993d6f1334206c1) |
| fund Ana                                       | deployer                | 21,000    | [0x3e133556…](https://testnet.bscscan.com/tx/0x3e13355633907a80609a22138b036b606f8ca4e0c519906459f67246f3b9cffb) |
| fund Ben                                       | deployer                | 21,000    | [0xf358da3f…](https://testnet.bscscan.com/tx/0xf358da3f552f8df2868b1de584995a252700594d9ca012e2a7f694f44f5df6f4) |
| fund client (Harbor Studio)                    | deployer                | 21,000    | [0x35f2a619…](https://testnet.bscscan.com/tx/0x35f2a61939caa85c7d10e86848cbc1a626cf6a11aff26db92f659b34effc4f46) |
| fund client (load test)                        | deployer                | 21,000    | [0x003415b9…](https://testnet.bscscan.com/tx/0x003415b95ea13dcf8301e7367ecb95fc79e0e53b79ffa9ced3ac515501ad0f9a) |
| fund client (after one hour)                   | deployer                | 21,000    | [0xb2a5397e…](https://testnet.bscscan.com/tx/0xb2a5397eedfc318514f58979f987e980ca408954eefa8707dafccc3e8c5bc214) |
| mint test USDC: client (Harbor Studio)         | client (Harbor Studio)  | 52,587    | [0xa3a1da98…](https://testnet.bscscan.com/tx/0xa3a1da98b32f56eb7b66024598565895ff33e07e9751437bef45c8dd1fc2f737) |
| approve the wrapper: client (Harbor Studio)    | client (Harbor Studio)  | 46,904    | [0x11f0472d…](https://testnet.bscscan.com/tx/0x11f0472d34bddcd49f91e3137c8384f52d078c08772a68ccd38f3fee9a556954) |
| wrap: client (Harbor Studio)                   | client (Harbor Studio)  | 374,973   | [0x87572fde…](https://testnet.bscscan.com/tx/0x87572fde47aae04e2dc71fec769f6744d93982ee4ca266908291eddc28020fe5) |
| allow CutIn for 1 hour: client (Harbor Studio) | client (Harbor Studio)  | 51,210    | [0xae825573…](https://testnet.bscscan.com/tx/0xae825573b623bc5c49fdcb0e43842d698902fbd1371bdf559fdb3971092999bb) |
| Ana seals Harbor Studio                        | Ana                     | 347,176   | [0xa2f0a809…](https://testnet.bscscan.com/tx/0xa2f0a809a620ce1c1343faf9873d1c3c16afffb69abae210ea659e004d231dab) |
| Ben seals Pine & Co                            | Ben                     | 330,088   | [0x1d443d8e…](https://testnet.bscscan.com/tx/0x1d443d8e29616d57f771139ccf99908092831cfa99f7c23a5e0fa983e1cfcdc3) |
| Harbor Studio joins                            | client (Harbor Studio)  | 610,742   | [0x979d705c…](https://testnet.bscscan.com/tx/0x979d705ccb71428fa4296058555b395ba950b9dc5ad6bad81f26c55739650bb9) |
| compare the names                              | deployer                | 379,291   | [0x0d4e9d96…](https://testnet.bscscan.com/tx/0x0d4e9d96b39ef8292a6c999b51264531d60038964e850276ac6a827d32b0d2e2) |
| Harbor Studio pays $10,000                     | client (Harbor Studio)  | 973,959   | [0x818c4d1a…](https://testnet.bscscan.com/tx/0x818c4d1a0cb1578ee87131743dd77df0f1315377e3e1a6c010b07a773d311937) |
| one claimBatch pays Ana and Ben                | deployer                | 925,125   | [0x17925421…](https://testnet.bscscan.com/tx/0x1792542188ac54d684e8bcf628b38d24ae355091baabf9256edfd25700d116bd) |
| claim cashback                                 | deployer                | 477,339   | [0x04c7a2d2…](https://testnet.bscscan.com/tx/0x04c7a2d2c3a014819a8ed4165f05c815046f0f9918cbd166a5edbb69762db112) |
| firm withdraws                                 | demo firm               | 497,206   | [0x87e97752…](https://testnet.bscscan.com/tx/0x87e97752edea52001758d23899df3133ca6d22aa6fcb3365df90476429bbc18f) |
| timing payment 2                               | client (Harbor Studio)  | 926,629   | [0x3dfd3336…](https://testnet.bscscan.com/tx/0x3dfd333650a8645df21f24fc75582704dc64b286dca38aa22e30f202dec4060b) |
| timing claimBatch 2                            | deployer                | 874,323   | [0x9196218b…](https://testnet.bscscan.com/tx/0x9196218b157b0edd9ab01fa341f41d6fcf90875edb195e87fce09d1706830c3f) |
| timing payment 3                               | client (Harbor Studio)  | 926,689   | [0x98eb66ff…](https://testnet.bscscan.com/tx/0x98eb66ffeab4d64943b048caae09755d5b756b4600609caf164b40b514d4762d) |
| timing claimBatch 3                            | deployer                | 874,323   | [0xae63f941…](https://testnet.bscscan.com/tx/0xae63f9413b0b206ac74013a3fec2e2d99c77388e0d71f51aa8692db306eabc1b) |
| load seal 4                                    | extra introducer 4      | 330,076   | [0x6ee711f3…](https://testnet.bscscan.com/tx/0x6ee711f32592f855a705b92f02a2c3030b2f198d5a372e90f3369e96ae430a1d) |
| load seal 3                                    | extra introducer 3      | 330,076   | [0xaa65cabc…](https://testnet.bscscan.com/tx/0xaa65cabc0b1ddcc8ad8e49cd32466401349081291b0eee3f2db6d60305b66e3b) |
| load seal 2                                    | extra introducer 2      | 330,076   | [0xf3799d1b…](https://testnet.bscscan.com/tx/0xf3799d1bb7ed2e19f904fc3df106fe20b0297e9241a3b7fd30868d52e02012a5) |
| load seal 1                                    | extra introducer 1      | 330,088   | [0x1c5d5eb1…](https://testnet.bscscan.com/tx/0x1c5d5eb1c8d131bead67d13f6b6982aac1aeda1804d5aaed6491916073fabe4e) |
| load seal 5                                    | extra introducer 5      | 330,076   | [0x26ffa6b7…](https://testnet.bscscan.com/tx/0x26ffa6b7f5fc56ba09dedfc2b4db334bbb1cd3176b93d88ab3fac668378c44b9) |
| load seal 8                                    | deployer                | 330,076   | [0x4b0bd663…](https://testnet.bscscan.com/tx/0x4b0bd663963142a82980d6016c354f268dfa4a097f48be24aa0aaf32c7f8bd03) |
| load seal 7                                    | Ben                     | 312,952   | [0x9b28ab9e…](https://testnet.bscscan.com/tx/0x9b28ab9e9696d05d7f927efb9423f580739c9c6fc385c759a6a3b485852acb1f) |
| load seal 6                                    | Ana                     | 312,976   | [0x8d885445…](https://testnet.bscscan.com/tx/0x8d885445d0fab7d1300504a1bdc7fa1afd77d72b8d08987983cfc9d03366b2c2) |
| load seal 10                                   | extra introducer 2      | 312,988   | [0x89c991c1…](https://testnet.bscscan.com/tx/0x89c991c1763011d0b8cd1d8ef34b5bc7dc82b89c3fae45f5c6ef6d98026a8c5c) |
| load seal 11                                   | extra introducer 3      | 312,976   | [0xd80f313b…](https://testnet.bscscan.com/tx/0xd80f313b6ffe545a92a0f80fdd8345eeeec7c776f0f5a4042d3b6527564e45b0) |
| load seal 9                                    | extra introducer 1      | 312,976   | [0x64697189…](https://testnet.bscscan.com/tx/0x6469718937afe3373753b35a1dc0a82183ff175f4cb0b38ab9883fe64c6224ba) |
| load seal 12                                   | extra introducer 4      | 312,976   | [0xad877172…](https://testnet.bscscan.com/tx/0xad87717239425d71a6245265bd9e0547349e80c2303b43158f253c4bafe302ff) |
| load seal 14                                   | Ana                     | 312,976   | [0x6d119c36…](https://testnet.bscscan.com/tx/0x6d119c366cce0bfb6d8135223d6751efd370de6638a5ae06213f536c73600cac) |
| load seal 13                                   | extra introducer 5      | 312,964   | [0x769b26f4…](https://testnet.bscscan.com/tx/0x769b26f403eef94a0951f72eea568078c8d206852a3590d72ce1f2c3b5c0ff29) |
| load seal 16                                   | deployer                | 312,976   | [0x2c33cdbe…](https://testnet.bscscan.com/tx/0x2c33cdbea0e9e1bea8b8af374dd62bce83f88880b48c4116775a4875c03ab5b6) |
| load seal 15                                   | Ben                     | 312,976   | [0x240bb2ac…](https://testnet.bscscan.com/tx/0x240bb2ac0c1ca3a892c82d93d431a77cc7e5b47a9cc7af2c5c92df88e9e64078) |
| load seal 18                                   | extra introducer 2      | 312,988   | [0xc99c646f…](https://testnet.bscscan.com/tx/0xc99c646fb665ee1c6bfb92cc4636a032d7eca948efa75435b95c60405b93af3d) |
| load seal 20                                   | extra introducer 4      | 312,964   | [0x7eff707d…](https://testnet.bscscan.com/tx/0x7eff707dbc9a17757bbed56a06c2b897184f16f38c9b6b76743722dbc912a4aa) |
| load seal 19                                   | extra introducer 3      | 312,988   | [0x29ddf3f5…](https://testnet.bscscan.com/tx/0x29ddf3f5baf600e5aa5b0c27e1de75cc958815f00131a57c26dfeba817c1ddd0) |
| load seal 17                                   | extra introducer 1      | 312,976   | [0x2a517b1e…](https://testnet.bscscan.com/tx/0x2a517b1ec29be45d5f0adeaafe183765267af9dc2f313d188c4f406ca90fd56d) |
| load seal 21                                   | extra introducer 5      | 312,988   | [0xc273529e…](https://testnet.bscscan.com/tx/0xc273529ed215235fcb5e25ec16b9e5d9d0c275148c09ef674a1ee0a76e1f3f79) |
| load seal 23                                   | Ben                     | 312,988   | [0x342515de…](https://testnet.bscscan.com/tx/0x342515ded8f738082e8bc67ffb0a909a76d7e11fb4923abc381ae5c7d28a7cab) |
| load seal 24                                   | deployer                | 312,988   | [0x712cb304…](https://testnet.bscscan.com/tx/0x712cb304be441ccb6e8e06a38b3b2eba2619ea5e134d7ee1f901e99969f54ba6) |
| load seal 22                                   | Ana                     | 312,988   | [0xa05f266b…](https://testnet.bscscan.com/tx/0xa05f266bc71ef49e467d79ad438f7155a4f6bf5bc75f6557e168eaed3b58d097) |
| load seal 25                                   | extra introducer 1      | 312,976   | [0xd19d1efe…](https://testnet.bscscan.com/tx/0xd19d1efeb98ada92ed2a6e7d6fa38e2b5c938a78a5873bcbf1e91125adf9a299) |
| mint test USDC: client (load test)             | client (load test)      | 52,587    | [0xad590419…](https://testnet.bscscan.com/tx/0xad590419c12ae1351867e8c11647cee1387d6f100f6a9532825d5cd40f06611f) |
| approve the wrapper: client (load test)        | client (load test)      | 46,904    | [0x48269880…](https://testnet.bscscan.com/tx/0x48269880a28539471831a9ab80ffd1d1348b293849c1fcf4825668f8d1b1da1e) |
| wrap: client (load test)                       | client (load test)      | 374,973   | [0xd8625a32…](https://testnet.bscscan.com/tx/0xd8625a32eda64ce87f7d07b0ea050cdd7eb0fb4b21638f7794c339f3390c4dd2) |
| allow CutIn for 1 hour: client (load test)     | client (load test)      | 51,210    | [0xc652108f…](https://testnet.bscscan.com/tx/0xc652108fb19bf8aefddb2896654e98cbd31771712a2dbeae71938ae9abc5ee4f) |
| load client joins                              | client (load test)      | 593,714   | [0x982a3b12…](https://testnet.bscscan.com/tx/0x982a3b125cb029a07692f0c7f063ee5cec16b873161ab60580b7122836da7d02) |
| full check of 25                               | deployer                | 3,225,427 | [0xc7d9ac3a…](https://testnet.bscscan.com/tx/0xc7d9ac3ae643ab42ac4b7d099dcbdd3394bc2f5a3f5697ed70a6bf1dea5c114a) |
| check the rest                                 | deployer                | 362,203   | [0x39db65a0…](https://testnet.bscscan.com/tx/0x39db65a077cdd387ef4a11f7ba5ebaa303ac7b43540c1ccf201bc55a9f89141d) |
| load client pays $10,000                       | client (load test)      | 924,677   | [0x9dde1358…](https://testnet.bscscan.com/tx/0x9dde13584ea16d9adbe67c25eafac33d9e5c8d3943c07e72119ef12749feaea1) |
| claimBatch of 8                                | deployer                | 3,200,788 | [0x9aaaa1dc…](https://testnet.bscscan.com/tx/0x9aaaa1dcb4e7c83e10aeef0fb59072fca8acf458e46e5d22c64fe0e6e5e2f47e) |
| claimBatch from 10                             | deployer                | 3,175,387 | [0x2b9b4df1…](https://testnet.bscscan.com/tx/0x2b9b4df1214e91c65a172cb243d43b0c6e69faeef8e3a22f05b151d17f5f2c27) |
| claimBatch from 18                             | deployer                | 3,175,387 | [0x8b54fb74…](https://testnet.bscscan.com/tx/0x8b54fb746962d4c7c1d2bd574711b664cca7c431823408d343a459dc3d5cf595) |
| claimBatch from 26                             | deployer                | 490,839   | [0x8ead8059…](https://testnet.bscscan.com/tx/0x8ead8059cee3cca1a044f2fa7fce38861f20e929a4ed64c892698438d840b7f9) |
| advanceFirstLive                               | deployer                | 113,845   | [0x29000db1…](https://testnet.bscscan.com/tx/0x29000db17bcefb48b4a73e607ba47b07dc939bba1f31465bfd2f9255cfbe0d07) |
| Ana seals a fresh name                         | Ana                     | 312,988   | [0x7e0f1541…](https://testnet.bscscan.com/tx/0x7e0f1541af54964be04b64806e77b96f53c60601fd141dd7f24cb42876f1807d) |
| late client joins                              | client (after one hour) | 633,490   | [0xb690f604…](https://testnet.bscscan.com/tx/0xb690f604deb6fb0c07a759650804c6f34ad6c00389c60ca0fc8738d403bf9042) |
| check for the late client                      | deployer                | 238,459   | [0x857b15d3…](https://testnet.bscscan.com/tx/0x857b15d32b0a33c96934f26c52d5842af6d42d53d55ce3ad7be9763283143998) |
