# The live demo

Anyone can run CutIn on BNB Smart Chain testnet without a wallet. The people are pretend, the money is test money, and every transaction is real. It uses the demo copy of the contract, `0x3271A2D3b5e4b0B3b6E3B655700C998489Eb4921`.

## How it works

1. The website asks the server for a run. The server gives it three unused wallets (Ana, Ben and the client) and a new company name ending in `.example`.
2. While the visitor reads, the server encrypts the names and the payment.
3. Each button sends real transactions and waits until the network confirms them.
4. "Open as Ana" decrypts with Ana's own key. The firm's result is what this one payment added to its total.

The server plays all four people, so in this demo it knows the names. In real use they are encrypted in the introducer's browser.

## Safety

- **Nothing is paid twice.** Every transaction is fixed in advance, including its number in the wallet. Asking again sends the same transaction, and the blockchain accepts it once.
- **The browser cannot change a run.** It carries a signed note from step to step.
- **Limits:** starts per visitor per hour, runs per day, active names and gas price. The per-visitor limit is kept in memory, so it only slows abuse down.
- **Test money only.** The wallets come from one seed that holds nothing of value.

## Commands

| Command                                                                 | What it does                                                   |
| ----------------------------------------------------------------------- | -------------------------------------------------------------- |
| `PART=status npx hardhat run scripts/demo-kits.ts --network bscTestnet` | Shows how many runs are ready. Private: it needs the keystore  |
| `PART=plan KITS=20 ...`                                                 | Shows the cost. Sends nothing                                  |
| `PART=prepare KITS=20 ...`                                              | Prepares until 20 unused runs are ready                        |
| `PART=sweep ...`                                                        | Sends leftover test BNB back                                   |
| `RUNS=10 npx hardhat run scripts/live-runs.ts --network bscTestnet`     | Measures real runs                                             |
| `npx hardhat run scripts/demo-local.ts`                                 | The demo's server on the simulator, for working on the website |

## Measured on the website, December 31, 2026

These runs used the first version of the contract. On the new one, one run through the same server code on a Mac took 54 s and gave the right amounts, and one run on the live website on January 1, 2027 took 57 s and did too.

`cutin-eight.vercel.app`, free plan. The visitor pressed every button at once, so nothing could be prepared while reading. All 10 runs gave the right amounts.

### One visitor at a time (median 47 s)

| Time (UTC) | Total | Sealing | Opening | Names compared | Result        |
| ---------- | ----- | ------- | ------- | -------------- | ------------- |
| 12:02      | 81 s  | 36 s    | 39 s    | 54             | Right amounts |
| 12:04      | 59 s  | 18 s    | 34 s    | 56             | Right amounts |
| 12:38      | 45 s  | 17 s    | 23 s    | 18             | Right amounts |
| 12:39      | 47 s  | 18 s    | 23 s    | 20             | Right amounts |
| 12:39      | 47 s  | 18 s    | 23 s    | 22             | Right amounts |

### Five visitors at once (median 171 s)

| Time (UTC) | Total | Sealing | Opening | Names compared | Result        |
| ---------- | ----- | ------- | ------- | -------------- | ------------- |
| 12:35      | 175 s | 100 s   | 67 s    | 16             | Right amounts |
| 12:35      | 136 s | 99 s    | 31 s    | 8              | Right amounts |
| 12:35      | 165 s | 99 s    | 58 s    | 16             | Right amounts |
| 12:35      | 171 s | 100 s   | 63 s    | 16             | Right amounts |
| 12:35      | 185 s | 100 s   | 77 s    | 16             | Right amounts |

**Known problem: a crowd is slow.** One encryption keeps the free server busy for several seconds, and each visitor needs four. These five came while the server was asleep, so 20 encryptions waited for one small computer. In a later test of the encryption alone, with the server awake, the names of five visitors were ready after 17 to 31 seconds. Opening is slower too when several people do it at once, and the cause of that is not fully known. After a minute the page says so and offers the recording. Encrypting in the visitor's browser would take this work off the server.

## Measured from one computer, December 31, 2026

From this computer, not from the website's host. The visitor pressed every button at once. Ana got $400, Ben $0, the client $100 and the firm $9,500 in all 20 runs, and no run failed. Every transaction is in `live-runs.json`.

### Ten runs, one after the other (median 38 s)

| Run | Total | Slowest step              | Names compared | Gas       | Result        |
| --- | ----- | ------------------------- | -------------- | --------- | ------------- |
| 1   | 42 s  | opening the results, 14 s | 2              | 3,983,094 | Right amounts |
| 2   | 40 s  | opening the results, 16 s | 4              | 4,230,559 | Right amounts |
| 3   | 37 s  | opening the results, 22 s | 6              | 4,478,035 | Right amounts |
| 4   | 38 s  | opening the results, 20 s | 8              | 4,725,544 | Right amounts |
| 5   | 33 s  | opening the results, 18 s | 10             | 4,973,038 | Right amounts |
| 6   | 39 s  | opening the results, 22 s | 12             | 5,220,479 | Right amounts |
| 7   | 36 s  | opening the results, 20 s | 14             | 5,468,041 | Right amounts |
| 8   | 34 s  | opening the results, 19 s | 16             | 5,715,419 | Right amounts |
| 9   | 38 s  | opening the results, 22 s | 18             | 5,962,974 | Right amounts |
| 10  | 38 s  | opening the results, 22 s | 20             | 6,210,464 | Right amounts |

### Five visitors at once, done twice (median 94 s)

| Run | Total | Slowest step              | Names compared | Gas       | Result        |
| --- | ----- | ------------------------- | -------------- | --------- | ------------- |
| 11  | 102 s | opening the results, 73 s | 30             | 7,522,784 | Right amounts |
| 12  | 81 s  | opening the results, 53 s | 30             | 7,562,604 | Right amounts |
| 13  | 83 s  | opening the results, 55 s | 30             | 7,562,584 | Right amounts |
| 14  | 96 s  | opening the results, 67 s | 30             | 8,738,560 | Right amounts |
| 15  | 108 s | opening the results, 78 s | 30             | 9,414,941 | Right amounts |
| 16  | 104 s | opening the results, 73 s | 40             | 9,950,564 | Right amounts |
| 17  | 90 s  | opening the results, 58 s | 40             | 8,800,047 | Right amounts |
| 18  | 92 s  | opening the results, 61 s | 40             | 8,760,211 | Right amounts |
| 19  | 87 s  | opening the results, 56 s | 40             | 8,907,366 | Right amounts |
| 20  | 106 s | opening the results, 74 s | 40             | 8,760,219 | Right amounts |

Opening took about a minute with five at once here as well. Zama's service refused no requests: the results were not computed yet. A third try is not in the table, because the computer fell asleep in the middle and its results were not saved.

Gas grows with each run because every client is compared with all names from the last hour.
