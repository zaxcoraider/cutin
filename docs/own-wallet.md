# Using CutIn with your own wallet

Three pages work on the main contract: `/introduce`, `/client` and `/firm`.

## Wallets

- **Test wallet:** made in the page and kept only in that browser (`localStorage`). There is one per page, so one person can play the introducer and the client. Test money only.
- **Browser wallet:** found with EIP-6963, for example MetaMask. The page offers to switch to BNB Smart Chain testnet.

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

After a payment there is one button for everyone on the client's list, winners and losers together. No button exists that only a winner would press.

## Limits

- Lists show the newest 200 entries. Public test network addresses do not give out old events, so the lists come from the contract.
- The page can warn about a low balance, but the contract cannot: a payment without enough money moves an encrypted zero.
- Limits per visitor are kept in memory, so they only slow abuse down.

## Try it without a real network

```bash
npx hardhat run scripts/app-local.ts     # prints the settings for the next command
VITE_SIMULATOR=1 VITE_CUTIN=... VITE_TOKEN=... npx vite build web --outDir /tmp/cutin-sim --emptyOutDir
npx vite preview web --outDir /tmp/cutin-sim
node scripts/app-check.ts                # three people in three browsers, 15 checks
```
