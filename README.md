# CutIn

**Introduce a client in secret. When they pay, your fee is paid automatically.**

[Live demo](https://cutin-eight.vercel.app/demo) · [Website](https://cutin-eight.vercel.app) · [Proof page](https://cutin-eight.vercel.app/proof) · [Contract](https://testnet.bscscan.com/address/0xadf666B534e7f392341556b4C0C6EF2DC151E1e2) · [Nym routing report](docs/nym-report.md)

BNB Smart Chain testnet, with Zama and Nym. Test money only. Not audited.

## The proof

**The same theft, before and after.** Ben guesses the company that Ana is about to introduce, and seals it first. The company then pays $10,000.

|                                                 | Ana, the real introducer | Ben, the guesser |
| ----------------------------------------------- | ------------------------ | ---------------- |
| Our first version: the first to seal a name won | $0                       | $400             |
| **CutIn now: the client confirms Ana, sealed**  | **$400**                 | **$0**           |

- **Repeat it:** `npx hardhat test test/CutIn.introducer.ts` runs the theft on both contracts, in a simulator.
- **With real encryption:** on the testnet, with a $1,000 payment, Ana opened $40 and Ben $0. [All 23 transactions](docs/testnet-run.md).
- **The public can't see who won:** we compared 40 results, 4 of them wins, and [found no difference](docs/same-record.md). Anyone can repeat the check without a key.

## See it

| Both names are sealed                                   | Everyone opens only their own result                    |
| ------------------------------------------------------- | ------------------------------------------------------- |
| ![Two sealed names in the demo](docs/images/sealed.png) | ![Ana opens $400, Ben nothing](docs/images/results.png) |
| **The website**                                         | **Use it yourself**                                     |
| ![The home page](docs/images/home.png)                  | ![The introducer's page](docs/images/introduce.png)     |

## What it does for you

- **Share a lead safely.** Seal the company's name before you tell the firm. Nobody else can read it.
- **A lucky guess wins nothing.** The client has to name you, and that is sealed too.
- **No chasing.** Your fee comes out of each payment made through CutIn.
- **Your earnings stay yours.** Only you can open your amount.
- **The client has a reason to stay.** It gets cashback.

## Try it in 60 seconds

No wallet, no sign-up. Pretend people, real testnet transactions.

1. Open the [live demo](https://cutin-eight.vercel.app/demo) and press **Seal both names**. Ben, who only guessed, goes first.
2. Press **Compare the names**, **Pay $10,000**, then **Pay everyone's claims**.
3. Press **Open as Ana**: $400. Press **Open as Ben**: nothing.

Test network slow? Switch to **Recorded** at the top. It replays a real run at once.

**One more minute:** open [Proof](https://cutin-eight.vercel.app/proof) and follow "Two minutes, three checks".

## How it uses Zama

**Would it break if the data were public? Yes.** Anyone could read the list and take the lead. Hiding names behind a plain hash doesn't help, because company names are easy to guess and try.

- **Compare without opening:** the contract checks the sealed company and the sealed introducer with `FHE.eq` and `FHE.and`. [`check`](contracts/CutIn.sol#L308)
- **Split without opening:** fee, cashback and the firm's share are calculated on an encrypted amount, and paid in Zama's confidential test dollar (ERC-7984). [`pay`](contracts/CutIn.sol#L263)
- **Pay winners and losers alike:** everyone on the list gets a sealed amount, and for most it is zero. [`payOut`](contracts/CutIn.sol#L338)

| Data                              | Who can read it |
| --------------------------------- | --------------- |
| Company name in an introduction   | Nobody          |
| Who introduced a client           | Nobody          |
| Whether the client confirmed you  | You             |
| Your fee                          | You             |
| A payment                         | The payer       |
| Cashback                          | The client      |
| The firm's unpaid balance         | The firm        |
| Which wallets took part, and when | **Everyone**    |

## How it uses Nym

Zama hides **what** you wrote. Nym hides **where it came from**. Press **Turn on private mode** on the introducer's or client's page, and its calls to BNB Chain, Zama and our server go through Nym's network.

- **Without it,** those services see your internet address next to your sealed introduction.
- **No way around it:** if Nym fails, calls fail. They never go out directly. All four kinds of bypass we tried were blocked.
- **Cost:** a whole run took 278 seconds with Nym and 100 without (middle of 3 runs each, on the first version). One run on the current version took 258 seconds. [Full routing report](docs/nym-report.md) · [Code](web/src/app/private.ts)

## How it works

1. **Ana seals** a company's name in her browser and leaves a small deposit, which she gets back after expiry.
2. **The company joins.** It proves its website and names Ana, encrypted.
3. **The contract compares** the sealed names. Ana, and only she, can open "confirmed". Now she can tell the firm.
4. **The company pays** the firm through CutIn. The payment is split: 4% to Ana, 1% back to the client, 95% to the firm.
5. **Everyone on the list is paid in order,** most of them a sealed zero.

## For the judges

| Zama asks for     | Where to look                                                                                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Use case          | [The theft, before and after](#the-proof)                                                                                                                                      |
| Confidentiality   | [Who can read what](#how-it-uses-zama), and [what still leaks](docs/DETAILS.md#what-still-leaks)                                                                               |
| Functionality     | [Live demo](https://cutin-eight.vercel.app/demo), [every transaction](docs/testnet-run.md)                                                                                     |
| User experience   | No wallet needed. 30 of 30 measured demo runs gave the right amounts, on the first version. [Times](docs/live-demo.md), slow ones included                                     |
| Mainnet readiness | 126 automated tests, [source verified](https://sourcify.dev/server/repo-ui/97/0xadf666B534e7f392341556b4C0C6EF2DC151E1e2), and the [path to mainnet](#before-real-money) below |

| Nym asks for          | Where to look                                                                             |
| --------------------- | ----------------------------------------------------------------------------------------- |
| Network-flow coverage | [Every connection, and why three kinds are direct](docs/nym-report.md#1-every-connection) |
| Routing report        | [All four parts](docs/nym-report.md), with [raw data](docs/nym-runs.json)                 |
| Works on BNB Chain    | Five full private runs with real transactions, one of them on the current contract        |
| BNB stack             | BNB Smart Chain testnet contract, public BNB RPC calls through Nym                        |

## Honest limits

- **Outside payments:** if the firm and the client pay each other elsewhere, CutIn can't see it.
- **A dishonest client can keep the fee** by naming its own second wallet. Ana would see that she wasn't confirmed, before she tells the firm.
- **Wallets and times are public,** and our server is trusted to check a company's website.

[Every limit and leak we know](docs/DETAILS.md)

### Before real money

An outside audit, a real confidential dollar instead of the test one, more than one signer for company checks, and a deposit from the firm.

## Run it yourself

Needs Node.js 22.23.4 or later.

```sh
npm install
npx hardhat test                     # 126 tests in Zama's simulator, which does not really encrypt
node scripts/same-record-check.ts    # can the public see who won? reads the real testnet, no key needed
```

More: [the website with your own wallet](docs/own-wallet.md) · [company checks](docs/identity-server.md) · [demo contract](docs/demo-contract.md)

Built on Zama's Hardhat template. The Nym code is based on our earlier project [SameTray](https://github.com/zaxcoraider/sametray).
