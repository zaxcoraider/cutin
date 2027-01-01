# Can the public see who won?

No, not in anything we compared. Tested on BNB Smart Chain testnet on January 1, 2027, with the demo contract `0xF4EA4fec3425f507f05237a117Ec6ba87A1a2680`. It has the same code as the main contract.

## A fair test

Comparing one winner with one loser proves little: their places in the list differ too. So four introducers each sealed a company, and five clients joined. The first client matched nobody, and each of the others matched one introducer. Every introducer won once and lost four times, from the same wallet and the same place. Each client paid $1,000 twice: once paid out all together, as the website does, and once one by one.

Afterwards everyone opened their own amounts. All 40 were right: $40 for a winner, $0 for the others.

## What we compared

Every event of each transaction, including each step of the encrypted calculation that Zama's contracts write down, and the network fee. Wallets and encrypted values were replaced by the role they play.

| What the public sees        | Winners | Losers | Result   |
| --------------------------- | ------- | ------ | -------- |
| Comparing the name          | 4       | 16     | The same |
| Claim, one by one           | 4       | 16     | The same |
| Network fee of a claim      | 4       | 16     | The same |
| Claim, all together         | 4       | 12     | The same |
| Second payment of a client  | 4       | 1      | The same |
| Cashback of a client        | 4       | 1      | The same |
| Network fee of the cashback | 4       | 1      | The same |

For the last three, a winner is a client that somebody introduced.

## Two differences that do not show who won

- **4 gas:** the first encrypted transaction in a block costs 4 gas more than later ones. Two of the 4 winners and 4 of the 16 losers paid the lower fee. The block order explained every claim, and the check corrects for it.
- **A wallet's first private payment ever** takes other steps, for a winner and a loser alike. All four first ones are left out. They are our control: the check has to recognise them as different, and it does.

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
