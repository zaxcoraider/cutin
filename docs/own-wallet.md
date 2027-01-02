# Using CutIn with your own wallet

Three pages work on the main contract: `/introduce`, `/client` and `/firm`.

## Wallets

- **Test wallet:** made in the page and kept only in that browser (`localStorage`). There is one per page, so one person can play the introducer and the client. Test money only.
- **Browser wallet:** found with EIP-6963, for example MetaMask or Rabby. The page offers to switch to BNB Smart Chain testnet.

- **Private wallet:** only in private mode. MetaMask or Rabby signs one fixed message, and the page makes a separate wallet from that signature. It can move the cut to the visitor's own wallet at the end. The [Nym report](nym-report.md) has the details.

New wallets can ask our server for 0.002 test BNB, and for 20,000 test dollars once. The server's wallet holds only a little, and that is the most anyone could take.

## What leaves the browser

| Who        | What our server learns                                              | What everyone can see                       |
| ---------- | ------------------------------------------------------------------- | ------------------------------------------- |
| Introducer | Its wallet, if it asks for test money. **Never the company's name** | The wallet, the time and an encrypted value |
| Client     | The company's name and wallet, because it has to prove them         | The wallet, the times, encrypted amounts    |

The introducer's browser encrypts the name itself with Zama's SDK. The readable name is kept on that device only.

## Closing or refreshing the page

Every transaction is written down in the browser before it is sent.

- **Test wallet:** the same signed transaction is sent again. It can count only once.
- **Browser wallet:** with a transaction number, the page waits for it. If the page closed while the wallet was asking, it tells the visitor to check first.

## Claims

After a client joins or pays, our server compares the names and pays everyone on the list in order, even if the page is closed. If it does not answer, a button does the same from the client's own wallet. No button exists that only a winner would press.

## Naming the introducer

The introducer sends the client a link with their wallet after the `#` sign, so our server never gets it. The client's browser encrypts that wallet when it joins. Then the client gets a link back, and only the introducer can open whether they were confirmed.

## Limits

- Lists show the newest 200 entries. Public test network addresses do not give out old events, so the lists come from the contract.
- The page can warn about a low balance, but the contract cannot: a payment without enough money moves an encrypted zero.
- Limits per visitor are kept in memory, so they only slow abuse down.

## Measured on the real testnet, January 1, 2027

Two full runs with the new contract (the demo copy), two separate browsers each, pages served from a Mac, and nobody reading between the presses. Both gave $400.00 to the introducer.

| Step                                        | Run 1  | Run 2  |
| ------------------------------------------- | ------ | ------ |
| Introducer seals the name                   | 9.3 s  | 7.4 s  |
| Client joins, our server compares the names | 12.4 s | 15.9 s |
| Client pays                                 | 9.1 s  | 9.2 s  |
| Our server pays everyone                    | 10.3 s | 7.8 s  |
| Introducer opens the result                 | 18.7 s | 20.7 s |
| Everything, with getting test money         | 78 s   | 79 s   |

A third run, on the public website and the main contract, took 69 s and also gave $400.00.

## Measured with the first version, December 31, 2026

One full run from one computer, on the demo copy of the contract, with two separate browsers. The introducer's page was refreshed right after its transaction was written down.

| Step                                                   | Time |
| ------------------------------------------------------ | ---- |
| Encrypting the name in the browser, first time         | 11 s |
| Saving it on the network                               | 4 s  |
| Client proves a pretend company and joins              | 23 s |
| Comparing the names                                    | 2 s  |
| Paying: balance check, permission, encryption, payment | 19 s |
| Paying everyone's claims                               | 8 s  |
| Introducer opens the result, first time                | 31 s |

The introducer got $400.00 and the client had $10,100.00 of $20,000 left after paying $10,000. None of the 559 requests from the introducer's browser held the company's name or the number made from it.

A second full run on the public website and the main contract gave the same amounts in 100 s. None of its 149 requests from the introducer's browser held the name or the number made from it.

Also tested by hand on the live site with real MetaMask and Rabby wallets (January 2, 2027): seal, join, pay $10,000 and open the cut. MetaMask's introducer opened $400.00. On that day MetaMask showed a phishing warning for our address, which we [reported as a false alarm](https://github.com/MetaMask/eth-phishing-detect/issues/330542). Rabby showed none.

Private mode was also tested by hand with a real Rabby wallet on the same day, with the site running on a Mac: seal through Nym, get paid, and [move the cut to the own wallet](https://testnet.bscscan.com/tx/0xb4243a75fd8015aaf1382fb9eeeca2403786f8f91e1a7bc02918458b502f7fe5). Rabby then showed $800.00, which matches $400 from each of the two Rabby tests.

The same route also worked with a real MetaMask wallet on the live site, up to [moving everything to the own wallet](https://testnet.bscscan.com/tx/0x5b4835f3e46601a44686bf7899422fa1a6cfb46bdcaa66d7dce91b0742997873). MetaMask then showed $10,900.00: $400 from the first MetaMask test, $10,100 this private wallet had left from playing a client, and the new $400 cut.

Not tested yet: the firm's page on the real network.

## Try it without a real network

```bash
npx hardhat run scripts/app-local.ts     # prints the settings for the next command
VITE_SIMULATOR=1 VITE_CUTIN=... VITE_TOKEN=... npx vite build web --outDir /tmp/cutin-sim --emptyOutDir
npx vite preview web --outDir /tmp/cutin-sim
node scripts/app-check.ts                # three people in three browsers, 15 checks
```
