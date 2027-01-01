# CutIn

**Introduce in secret. Still get your cut.** Seal the name of a company you are about to introduce. When it signs up it names you, sealed too. If it then pays the firm, your fee is paid automatically, and nobody can read the list.

Status: [live on BNB Smart Chain testnet](https://testnet.bscscan.com/address/0xadf666B534e7f392341556b4C0C6EF2DC151E1e2) (chain 97), using Zama FHEVM. See the [full real run with every transaction](docs/testnet-run.md). Try it at [cutin-eight.vercel.app](https://cutin-eight.vercel.app). Not audited, test money only.

## What is private

| Data                            | Who can read it                            |
| ------------------------------- | ------------------------------------------ |
| Company name in an introduction | Nobody, not even through the contract      |
| Whether the client confirmed it | Only the wallet that made the introduction |
| Who introduced a client         | Nobody. The client's browser encrypts it   |
| Fee paid out                    | That introducer                            |
| Payment amount                  | The payer                                  |
| Cashback                        | The client's main wallet                   |
| The firm's unpaid balance       | The firm                                   |

## What still leaks

- **Public:** which wallets introduced, joined, linked, paid or were paid out, and when; the fee and cashback percentages; whether an introduction expired.
- **A confirmed introducer** can open that the client named them, so they know which client wallet belongs to the company they introduced. The fee percentage is public, so they can also work out each payment from their fee.
- **A guesser** learns nothing. "No" is the same answer for a wrong company and for a client that named somebody else.
- **Links:** the introducer's wallet and the client number come after the `#` sign, so our server never gets them. But whoever has a link can read it, and a public network node sees which client number an introducer's page asks about, unless private mode is on.
- **A client with cashback** learns that somebody introduced them, but not who.
- **The firm** can work out each payment's net amount by watching its balance, and can tell that some introduction won. If very few wallets introduced anyone before the client joined, it can guess which one.
- **Claims** look the same for winners and losers, but only if they are triggered for everyone. `payOut` always goes through the whole list in order, and our server calls it for everyone. A person who uses `claim` only for themselves gives a hint.
- **The company tag** is public. It is an HMAC made with the server's secret. If that secret leaks, company names can be guessed from the tags.

## Known limits

- A company with a second domain can join again. Subdomains count as the same company, but nothing links `acme.com` to `acme.io`.
- While the proof file is on a client's website, anyone who opens it can see that the company uses CutIn. The client is told to delete it after joining. Copies may stay in web archives.
- Firm and client can agree to pay outside the app.
- **A dishonest client can keep the fee.** It can seal its own name from a second wallet and name that wallet instead of the real introducer. The contract can't know who really made the introduction. What it does guarantee: the real introducer can see that they were not confirmed before they tell the firm.
- What a client answers to "Who introduced you?" is final. A client that names nobody, or the wrong wallet, can't correct it.
- Someone can slow down new clients by sealing many fake introductions, because each client must be compared with all live ones before it can pay. 1,000 fakes add 40 `check` calls, about 280 million gas, per new client. Deposits make this costly but do not prevent it: the money comes back after expiry. Joining skips up to 100 expired introductions by itself, and anyone can skip more with `advanceFirstLive`.
  - **Suggested deposit:** 0.01 test BNB on testnet, so testers can afford it, and about 0.05 BNB for real use, where 1,000 fakes would lock up 50 BNB for the whole lifetime. This is our judgement, not a measured figure.
- The identity server is trusted to check websites. A stolen signing key allows fake sign-ups, and the key cannot be changed after deployment.
- Our server pays for comparing and paying out, from a wallet with little test BNB and daily limits. Somebody can use those up. Then visitors get a button that does the same for everyone from their own wallet, and once a day our server finishes what is left.
- The live cUSDCMock can be paused or upgraded, and can block wallets. Payments and claims depend on it. A blocked wallet is skipped, so it can't hold up the others, and can be paid later with `claim`.

## The bug we found, and how we fixed it

**The bug.** In our first version, the first person to seal a company's name got the fee. A stranger who guessed "Harbor Studio will hire this firm" and sealed it before the real introducer took the money. The real introducer got $0.

**How we found it.** Not with a tool. The home page said "First match wins", and we asked: what if somebody else knows the name and is faster? A test against the old contract showed exactly that: $400 for the stranger, $0 for the introducer.

**The fix.** When a company joins, its browser also encrypts the wallet of the person who introduced it. An introduction wins only if the company **and** that wallet match. Naming somebody, somebody else or nobody looks the same from outside: same events, same calculation steps, same size.

**On the real testnet.** We ran the theft again on the new contract, with real encryption. Ben guessed the company and sealed it first. Ben opened $0 and Ana, whom the client named, opened $400. Then we [compared the public records](docs/same-record.md) of 40 results, 4 of them wins and 4 of them right guesses that were not named: no difference.

**See it yourself.** The old contract is kept in `contracts/prototype/CutInV1.sol`. `npx hardhat test test/CutIn.introducer.ts` runs the theft against it, then the same theft against the new one.

## Run it

Needs Node.js 22.23.4 or later.

```sh
npm install
npx hardhat test
```

The tests use Zama's local simulator, which does **not** encrypt anything. They check logic, access rights and cost units, not real encryption or speed. The token is a local stand-in that uses OpenZeppelin's ERC-7984 code, and a test wallet plays the identity server.

`contracts/prototype/FirstIntroV2.sol` is the first feasibility test, kept unchanged.
