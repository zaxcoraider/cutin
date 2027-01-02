# CutIn

**Introduce a client in secret. When they pay, your fee is paid automatically.**

[Live demo](https://cutin-eight.vercel.app/demo) · [Website](https://cutin-eight.vercel.app) · [Proof](https://cutin-eight.vercel.app/proof) · [Contract](https://testnet.bscscan.com/address/0xadf666B534e7f392341556b4C0C6EF2DC151E1e2)

## The problem

You tell a design firm about a company that needs a website. The firm signs the company, says thanks, and **your fee never comes**.

You could post the company's name publicly to prove it was your lead. But then anyone can take the client.

## What CutIn does

1. You **seal the company's name** before you tell the firm. Nobody can read it.
2. The company joins and **confirms that you introduced it**. That is secret too.
3. Each time it pays the firm through CutIn, **your cut comes to you by itself**.

On a $10,000 payment: **$400 to you**, $100 back to the company, $9,500 to the firm.

It is for freelancers, consultants and agencies who bring clients to other businesses.

## See it in 60 seconds

No wallet, no sign-up. The people are pretend, the testnet transactions are real.

1. Open the [live demo](https://cutin-eight.vercel.app/demo). **Ana** made the introduction. **Ben** only guessed the name, but he seals it first.
2. Press the gold button four times: the names are sealed, compared, and everyone is paid.
3. Press **Open as Ana**: $400. Press **Open as Ben**: nothing.

Is the test network slow? Press **Recorded** at the top to replay a real run at once.

![Ana opens $400, Ben gets nothing](docs/images/results.png)

## How it works

1. **Seal.** Ana's browser encrypts the company's name and saves it on BNB Smart Chain.
2. **Confirm.** The company joins, proves its website, and says that Ana introduced it. That is encrypted too.
3. **Tell.** Only Ana can see that she is confirmed. Now it is safe to tell the firm.
4. **Pay.** The company pays through CutIn, and the contract splits the money.

Ben loses because the company never named him. Everyone on the list is sent a sealed amount, even if it is zero, so **the public can't see who won**. We compared the public records of 40 results and [found no difference](docs/same-record.md).

## Why it needs Zama

**Would it work if the data were public? No.** Anyone could read the list and take the clients. With Zama, the contract compares names and splits money while both stay encrypted.

| What                                   | Who can read it on the blockchain |
| -------------------------------------- | --------------------------------- |
| The company's name, and whom it named  | Nobody                            |
| Your fee, and whether you're confirmed | Only you                          |
| The payment                            | The company that pays             |
| Which wallets took part, and when      | **Everyone**                      |

Our server learns one thing: the name of a company that joins, because it checks that company's website.

Code: [compare the names](contracts/CutIn.sol#L308) · [pay](contracts/CutIn.sol#L263) · [pay everyone](contracts/CutIn.sol#L338)

## Why it uses Nym

Zama hides **what** you wrote. Nym hides **where you are**.

Press **Turn on private mode**, and BNB Chain, Zama and our server see a shared Nym address when you seal, pay or open your money, not yours. If Nym fails, the calls stop. They never go out directly.

**You can use your own wallet.** MetaMask or Rabby signs one message (twice the first time), and that opens a separate private wallet. We never get the key to yours.

It is slower: a whole run on the live site took 289 seconds with Nym and 85 without. [Routing report](docs/nym-report.md) · [Code](web/src/app/private.ts)

## For judges

| You look for                        | Where to check it                                                                                                                                                                                                                                              |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Privacy is essential to the idea    | [Why it needs Zama](#why-it-needs-zama)                                                                                                                                                                                                                        |
| What is encrypted, and what leaks   | [Every detail](docs/DETAILS.md)                                                                                                                                                                                                                                |
| It works on BNB Smart Chain testnet | [All 23 transactions of one run](docs/testnet-run.md), or [three checks in two minutes](https://cutin-eight.vercel.app/proof)                                                                                                                                  |
| All traffic goes through Nym        | [Every connection, with the exceptions](docs/nym-report.md#1-every-connection), and [four attempts to get around it](docs/nym-report.md#3-what-stops-a-call-from-skipping-nym)                                                                                 |
| Real wallets                        | [Tested by hand with MetaMask and Rabby](docs/own-wallet.md), with and without private mode                                                                                                                                                                    |
| Clean and tested code               | 131 automated tests, and the contract's source is verified on [BscScan](https://testnet.bscscan.com/address/0xadf666B534e7f392341556b4C0C6EF2DC151E1e2#code) and [Sourcify](https://sourcify.dev/server/repo-ui/97/0xadf666B534e7f392341556b4C0C6EF2DC151E1e2) |
| The way to real money               | Still needed: an outside audit, a real confidential dollar, more than one signer for company checks, and a deposit from the firm                                                                                                                               |

## Honest limits

- If the firm and the company pay each other outside CutIn, it can't see that.
- A dishonest company can name its own second wallet and keep the fee. You would see that you aren't confirmed, before you tell the firm.
- This runs on a testnet with test money, and it is not audited.

## Run it yourself

Needs Node.js 22.23.4 or later.

```sh
npm install
npx hardhat test                     # 131 tests, in a simulator without real encryption
node scripts/same-record-check.ts    # checks the real testnet: can the public see who won?
```

Built on Zama's Hardhat template. The Nym code is based on our earlier project [SameTray](https://github.com/zaxcoraider/sametray).
