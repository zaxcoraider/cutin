# Nym routing report

Zama hides **what** an introducer wrote. Nym hides **where it came from**: with private mode on, the services CutIn calls see a shared Nym address instead of the visitor's internet address.

- **Measured:** January 1, 2027, with real BNB Smart Chain testnet transactions on the main contract. The page was served from a Mac, and its server calls went through Nym to https://cutin-eight.vercel.app.
- **Each run is the whole story:** an introducer seals a name, the company joins, pays $10,000 and pays out the claims, and the introducer opens the cut. Introducer and client each have their own browser profile and their own Nym connection.
- **Result:** 3 of 3 runs finished and gave the introducer the right $400.00. Nym's fake traffic and random delays stayed on.
- **On the public website:** a fourth private run, on https://cutin-eight.vercel.app itself, also gave $400.00, and all four bypass attempts were blocked. It was much slower: 479 seconds. Three calls got no answer and were sent again through Nym.
- **With the current contract:** on January 2, 2027, one private run on the public website gave $400.00 in 258 seconds. The client named the introducer, and our server paid everyone. No call failed. A direct `fetch` from a clean frame, a WebSocket and a new worker were blocked. In a separate visit to the site the same day, the page's own button reported its direct call as blocked too. The speed table below is from the first version.
- **With the visitor's own wallet:** the same day, another private run on the public website used a browser wallet (a pretend one, made by our test). It was only asked to connect and sign. After a refresh, one signature opened the same private wallet. It gave $400.00 and moved the cut to the browser wallet, in 289 seconds. No call failed, the browser reported no direct call, and all four bypass attempts were blocked. A person also did this with [a real Rabby wallet](own-wallet.md), with the site running on a Mac.
- **Code:** [`web/src/app/private.ts`](../web/src/app/private.ts) with `@nymproject/mix-fetch` 3.1.2. It is based on our earlier project [SameTray](https://github.com/zaxcoraider/sametray).

## 1. Every connection

After private mode is on:

| Destination                                                           | Used for                                 | Route  |
| --------------------------------------------------------------------- | ---------------------------------------- | ------ |
| `bsc-testnet-dataseed.bnbchain.org`, `bsc-testnet-rpc.publicnode.com` | Reading BNB Chain and sending payments   | Nym    |
| `relayer.testnet.zama.org`                                            | Sealing and opening amounts              | Nym    |
| `ethereum-sepolia-rpc.publicnode.com`                                 | Zama's SDK checks its keys there         | Nym    |
| `cutin-eight.vercel.app/api`                                          | Our server: company check and test money | Nym    |
| `api.ipify.org`                                                       | Shows the visitor which address it sees  | Nym    |
| `validator.nymtech.net` and one Nym entry gateway (`wss`, port 9001)  | The way into Nym                         | Direct |

Loaded directly **before** Nym starts, when the page has not used a wallet yet:

| Destination                                                     | Why direct                                |
| --------------------------------------------------------------- | ----------------------------------------- |
| Our own website: the page and all its code                      | Nym has to be loaded from somewhere       |
| Zama's list of public keys, and the key files it names (Amazon) | Large public files, the same for everyone |

Every page gets a new Nym identity, so Nym can't use it to tie a visitor's visits together, and two tabs can be open at once.

Cannot be covered: browser wallets like MetaMask and Rabby use their own connection. So in private mode they never send anything. The visitor's wallet only signs one fixed message, and the page makes a separate private wallet from that signature. The same wallet always opens the same private wallet, the key stays in the page's memory, and the private wallet sends everything through Nym. While it signs, the visitor's wallet may contact its own servers. They can learn that this wallet visited CutIn, but the page does not tell them the private wallet's address. Code: [`shared/private-wallet.ts`](../shared/private-wallet.ts).

Calls through Nym in runs 2 and 3: 49 by each introducer and 87 by each client. None failed. In run 1 our script did not read the counts.

## 2. Address seen by an outside service

Asked at `https://api.ipify.org` from inside the page.

| Run | Introducer through Nym | Client through Nym | Direct                  |
| --- | ---------------------- | ------------------ | ----------------------- |
| 1   | `50.118.225.214`       | `85.17.236.153`    | `203.0.113.7` (example) |
| 2   | `185.254.197.120`      | `13.140.146.241`   | `203.0.113.7` (example) |
| 3   | `46.29.238.235`        | `217.28.130.27`    | `203.0.113.7` (example) |

The direct address was asked from the same computer shortly after the runs, and differs from all six. It is replaced with an example, because it is a real person's. The raw results are in [`nym-runs.json`](nym-runs.json).

All six Nym addresses, and the two from the run on the public website, are in Nym's own public list of 621 exit gateways (`validator.nymtech.net`, same day).

## 3. What stops a call from skipping Nym

| Protection                                                                                                                 | Checked with                                  | Result         |
| -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | -------------- |
| Our code replaces `fetch`, and refuses `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`, WebRTC and WebTransport | Counting refused calls in normal use          | None needed    |
| The browser refuses every direct call (Content Security Policy), around our code too                                       | A direct `fetch` on purpose                   | Blocked 3 of 3 |
|                                                                                                                            | The same from a clean frame                   | Blocked 3 of 3 |
|                                                                                                                            | A direct WebSocket from a clean frame         | Blocked 3 of 3 |
|                                                                                                                            | A direct call from a new background worker    | Blocked 3 of 3 |
| No way back to a direct call                                                                                               | Nym stopped answering during an earlier trial | Calls failed   |

Direct requests that the test browser reported for the pages after Nym was ready: **0** in the first three runs. In the fourth there were 6, all to `validator.nymtech.net`, Nym's own directory, which is part of the way into Nym.

- **Zama's worker:** Zama's SDK normally encrypts in its own background worker, which would make calls that the page cannot catch. Private mode switches that worker off.
- **WebSockets:** Nym's gateways are not known in advance, so the site's policy must allow all `wss:` addresses. The page gets a stricter policy after Nym's worker has started, so only that worker can still use them. SameTray did not block this.
- **Limits:** the policy covers calls made by the page. It does not cover the visitor following a link, so wallet addresses are not links in private mode. Chrome also contacts Google by itself.

**Check it yourself:** turn on private mode, open "See every connection" and press **Try to get around Nym**.

## 4. Speed

Middle value of 3 runs, in seconds, with the range in brackets. Each row is a whole user action, including the time BNB Chain and Zama need. Runs overlapped: with Nym, runs 2 and 3 started 30 seconds apart; without Nym, all three did. The runs without Nym used the public website, and those with Nym a local copy of the page with the same server.

| Action                         | With Nym            | Without Nym         |
| ------------------------------ | ------------------- | ------------------- |
| Introducer: page and Nym ready | 15.0 (14.5 to 18.5) | 0.2 (0.2 to 0.9)    |
| Introducer: got test BNB       | 31.0 (31.0 to 37.5) | 7.2 (7.1 to 7.7)    |
| Introducer: sealed a name      | 42.9 (38.9 to 46.4) | 13.4 (12.9 to 13.4) |
| Client: page and Nym ready     | 18.4 (13.4 to 29.5) | 0.2 (0.2 to 0.4)    |
| Client: got test BNB           | 24.7 (24.7 to 29.7) | 9.0 (7.5 to 9.5)    |
| Client: joined                 | 21.9 (21.8 to 26.4) | 16.4 (15.9 to 19.4) |
| Client: compared the names     | 12.8 (9.8 to 12.9)  | 2.3 (2.3 to 2.3)    |
| Client: got test dollars       | 10.3 (9.3 to 11.8)  | 5.3 (5.3 to 5.3)    |
| Client: paid                   | 56.3 (51.5 to 65.2) | 19.9 (19.4 to 19.9) |
| Client: paid out the claims    | 29.8 (22.3 to 30.8) | 5.8 (5.8 to 7.8)    |
| Introducer: opened the cut     | 12.6 (12.1 to 15.1) | 19.2 (18.7 to 19.2) |
| **Whole story**                | 278 (267 to 304)    | 100 (99 to 101)     |

Opening the cut looks faster with Nym, but Nym does not speed it up. The likely reason: a new amount can only be read about 15 seconds after the payout, and with Nym more of that wait falls in the step before.

With the current contract, on the public website on January 2, 2027: one run with Nym took 289 seconds, and one without took 85.

Speed depends on the route Nym picks. The run on the public website is not in this table and took 479 seconds.

Some Nym exits accept a connection and then never answer. This happened in our first trial. Private mode now says "on" only after a real answer has come back, and it tries up to three exits.

A working route can also hang later. On January 2, 2027, we kept six private pages busy for a minute each, asking BNB Chain 22 times per page. Before we changed anything, five routes answered within 2.5 seconds every time. The sixth hung for about 20 seconds at a time, and 131 of 132 questions were answered. Private mode now asks again after 8 seconds. In a second round all 132 were answered, with two slow routes and 29 seconds as the slowest. If nothing comes back at all, the page says so and offers a new route. With the connection cut on purpose, that took 24 seconds.

## What Nym does not hide

- Moving the cut from the private wallet to the visitor's own wallet links the two in public, for good. The page says so first. The amount stays sealed.
- Wallet addresses, the times and the fact that somebody sealed a name or paid are public on BNB Chain.
- Our server still sees which company a client proves, and which wallet asks for test money.
- Our website sees the visitor's address when the page loads, before any wallet is used. Somebody who watches both the page load and the later calls could compare the times.
