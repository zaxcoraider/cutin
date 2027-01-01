# Can the public see who won?

No, not in anything we compared. Tested on BNB Smart Chain testnet on January 1, 2027, with the demo contract `0x3271A2D3b5e4b0B3b6E3B655700C998489Eb4921`. It has the same code as the main contract.

## A fair test

Comparing one winner with one loser proves little: their places in the list differ too. So four companies were each sealed twice, first by somebody who only guessed the name and then by the real introducer. Five clients joined. The first was another company and named nobody. Each of the others named its real introducer. So every real introducer won once and lost four times, from the same wallet and the same place, and every guesser was right once and still got nothing. Each client paid $1,000 twice: once paid out all together, and once one by one.

Afterwards everyone opened their own amounts. All 80 were right: $40 for the person the client named, $0 for everyone else, including the four who guessed right.

## What we compared

Every event of each transaction, including each step of the encrypted calculation that Zama's contracts write down, and the network fee. Wallets and encrypted values were replaced by the role they play.

| What the public sees                | Winners | Others | Guessed right among them | Result   |
| ----------------------------------- | ------- | ------ | ------------------------ | -------- |
| Comparing the name                  | 4       | 36     | 4                        | The same |
| Claim, one by one                   | 4       | 36     | 4                        | The same |
| Network fee of a claim, in gas      | 4       | 36     | 4                        | The same |
| Claim, all together                 | 4       | 28     | 4                        | The same |
| Second payment                      | 4       | 1      | –                        | The same |
| Cashback                            | 4       | 1      | –                        | The same |
| Network fee of the cashback, in gas | 4       | 1      | –                        | The same |

For the last three, a winner is a client that somebody introduced.

Our first try reported two differences. They came from our checker: client number 5 was confused with Zama's code 5 for a type of number. The checker now replaces a client's number only where an event names the client.

## Two differences that do not show who won

- **4 gas:** the first encrypted transaction in a block costs 4 gas more than later ones, whoever it is for. The check corrects for it.
- **A wallet's first private payment ever** takes other steps, for a winner and a loser alike. All eight first ones are left out. They are our control: the check has to recognise them as different, and it does.

## Check it yourself

No wallet and no key needed. It reads the transactions listed in [`same-record.json`](same-record.json) from a public address:

```bash
npm install
node scripts/same-record-check.ts
```

[`scripts/same-record.ts`](../scripts/same-record.ts) made the transactions.

## Limits

- It is a small test. It shows that the recorded steps are the same. That the encrypted values themselves reveal nothing rests on Zama's encryption.
- The public still sees which wallets sealed, joined, paid and claimed, and when.
- What people do later can reveal them, for example a winner who unwraps exactly $400.
- The firm can learn that some introduction won, because its own share is smaller.
