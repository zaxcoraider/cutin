# CutIn

**Introduce a client in secret. When they pay, your fee is paid automatically.**

[Live demo](https://cutin-eight.vercel.app/demo) · [Website](https://cutin-eight.vercel.app) · [Proof](https://cutin-eight.vercel.app/proof) · [Contract](https://testnet.bscscan.com/address/0xadf666B534e7f392341556b4C0C6EF2DC151E1e2)

## What is CutIn?

You know a company that needs a web designer. You tell a design firm its name. The firm says thanks, signs the client, and your fee never comes.

With CutIn, you **seal the client's name before you share it**. Nobody else can read it. When the client signs up, it confirms that you introduced it. From then on, each payment it makes through CutIn is split by itself: your cut goes to you.

It is for freelancers, consultants and agencies who bring clients to other businesses.

![Ana opens $400, Ben gets nothing](docs/images/results.png)

## Try it in 60 seconds

No wallet and no sign-up. The people are pretend, the testnet transactions are real.

1. Open the [live demo](https://cutin-eight.vercel.app/demo) and press **Seal both names**. Ana made the introduction. Ben only guessed the name, but he seals it first.
2. Press **Compare the names**, **Pay $10,000**, then **Pay everyone's claims**.
3. Press **Open as Ana**: $400. Press **Open as Ben**: nothing.

Is the test network slow? Press **Recorded** at the top to replay a real run at once.

## Does it work?

|                                            | Ana, who made the introduction | Ben, who guessed first |
| ------------------------------------------ | ------------------------------ | ---------------------- |
| Our first version: the first to seal wins  | $0                             | $400                   |
| **CutIn now: the client confirms who did** | **$400**                       | **$0**                 |

- **Test it:** `npx hardhat test test/CutIn.introducer.ts` runs both rows in a simulator.
- **On the real testnet:** with a $1,000 payment, Ana opened $40 and Ben $0. [See all 23 transactions](docs/testnet-run.md).
- **The public can't see who won:** we compared the public records of 40 results and [found no difference](docs/same-record.md).

## How it works

1. **Seal.** Ana's browser encrypts the company's name and stores it on BNB Smart Chain.
2. **Confirm.** The company proves its website and names Ana. That is encrypted too.
3. **Match.** The contract compares both without opening them. Only Ana can see that she is confirmed. Now she tells the firm.
4. **Pay.** The company pays through CutIn: 4% goes to Ana, 1% back to the company, 95% to the firm.

## Why it needs Zama

**If the names were public, anyone could read the list and take the client.** Zama lets the contract compare names and split money while both stay encrypted.

| Who can read it?                     |              |
| ------------------------------------ | ------------ |
| The company's name, and who it named | Nobody       |
| Your fee, and if you were confirmed  | Only you     |
| The payment                          | The payer    |
| Which wallets took part, and when    | **Everyone** |

Code: [compare](contracts/CutIn.sol#L308) · [pay](contracts/CutIn.sol#L263) · [pay out](contracts/CutIn.sol#L338)

## Why it uses Nym

Zama hides **what** you wrote. Nym hides **where it came from**. Press **Turn on private mode** on the introducer's or client's page, and BNB Chain, Zama and our server no longer see your internet address. If Nym fails, the calls stop. They never go out directly. You can still connect MetaMask or Rabby: your wallet signs one message, which opens a separate private wallet. Nothing on the blockchain links the two, until you move your cut to your own wallet.

It is slower: 278 seconds for a whole run instead of 100, on our first version. [Routing report](docs/nym-report.md) · [Code](web/src/app/private.ts)

## For judges

| Question                                | Answer                                                                                                                                     |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| What stays private, and what leaks?     | [Every detail](docs/DETAILS.md)                                                                                                            |
| Can I check it myself?                  | [Two minutes, three checks](https://cutin-eight.vercel.app/proof)                                                                          |
| Is the code tested?                     | 126 automated tests, and the [published source matches](https://sourcify.dev/server/repo-ui/97/0xadf666B534e7f392341556b4C0C6EF2DC151E1e2) |
| Does all traffic really go through Nym? | [Every connection, with the exceptions](docs/nym-report.md#1-every-connection)                                                             |
| What is missing before real money?      | An outside audit, a real confidential dollar, more than one signer for company checks, and a deposit from the firm                         |

## Honest limits

- If the firm and the client pay each other outside CutIn, it can't see that.
- A dishonest client can name its own second wallet and keep the fee. You would see that you weren't confirmed, before you tell the firm.
- This runs on a testnet with test money, and it is not audited.

## Run it yourself

Needs Node.js 22.23.4 or later.

```sh
npm install
npx hardhat test                     # 126 tests, in a simulator without real encryption
node scripts/same-record-check.ts    # checks the real testnet: can the public see who won?
```

[Use it with your own wallet](docs/own-wallet.md) · Built on Zama's Hardhat template. The Nym code is based on our earlier project [SameTray](https://github.com/zaxcoraider/sametray).
