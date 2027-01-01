# CutIn

**Introduce in secret. Still get your cut.** Seal the name of a company you are about to introduce. If it signs up and pays the firm, your fee is paid automatically, and nobody can read the list.

Status: [live on BNB Smart Chain testnet](https://testnet.bscscan.com/address/0xc263844F0B4E102Ae4f01E3877dFB2C1e6FFEFfa) (chain 97), using Zama FHEVM. See the [full real run with every transaction](docs/testnet-run.md). Try it at [cutin-eight.vercel.app](https://cutin-eight.vercel.app). Not audited, test money only.

## What is private

| Data                            | Who can read it                                        |
| ------------------------------- | ------------------------------------------------------ |
| Company name in an introduction | Nobody, not even through the contract                  |
| Whether an introduction won     | Nobody directly. Its owner can tell once a fee arrives |
| Fee paid out                    | That introducer                                        |
| Payment amount                  | The payer                                              |
| Cashback                        | The client's main wallet                               |
| The firm's unpaid balance       | The firm                                               |

## What still leaks

- **Public:** which wallets introduced, joined, linked, paid or were paid out, and when; the fee and cashback percentages; whether an introduction expired.
- **A winning introducer** can tell that they won, and which client wallet belongs to the company they introduced, once a claim brings a fee. Before the client pays, winners and losers all receive an encrypted zero, so sealing guesses reveals nothing. The fee percentage is public, so they can also work out each payment from their fee.
- **A client with cashback** learns that somebody introduced them, but not who.
- **The firm** can work out each payment's net amount by watching its balance, and can tell that some introduction won. If very few wallets introduced anyone before the client joined, it can guess which one.
- **Claims** look the same for winners and losers, but only if they are triggered for everyone. A person who claims only for themselves gives a hint.
- **The company tag** is public. It is an HMAC made with the server's secret. If that secret leaks, company names can be guessed from the tags.

## Known limits

- A company with a second domain can join again. Subdomains count as the same company, but nothing links `acme.com` to `acme.io`.
- While the proof file is on a client's website, anyone who opens it can see that the company uses CutIn. The client is told to delete it after joining. Copies may stay in web archives.
- Firm and client can agree to pay outside the app. A client can introduce itself through another wallet.
- Someone can guess by introducing many companies. Deposits and a per-wallet limit make this expensive, not impossible.
- Someone can slow down new clients by sealing many fake introductions, because each client must be compared with all live ones before it can pay. 1,000 fakes add 40 `check` calls, about 280 million gas, per new client. Deposits make this costly but do not prevent it: the money comes back after expiry. Expired introductions are skipped with `advanceFirstLive`.
  - **Suggested deposit:** 0.01 test BNB on testnet, so testers can afford it, and about 0.05 BNB for real use, where 1,000 fakes would lock up 50 BNB for the whole lifetime. This is our judgement, not a measured figure.
- The identity server is trusted to check websites. A stolen signing key allows fake sign-ups, and the key cannot be changed after deployment.
- The live cUSDCMock can be paused or upgraded, and can block wallets. Payments and claims depend on it.

## Run it

Needs Node.js 22.23.4 or later.

```sh
npm install
npx hardhat test
```

The tests use Zama's local simulator, which does **not** encrypt anything. They check logic, access rights and cost units, not real encryption or speed. The token is a local stand-in that uses OpenZeppelin's ERC-7984 code, and a test wallet plays the identity server.

`contracts/prototype/FirstIntroV2.sol` is the first feasibility test, kept unchanged.
