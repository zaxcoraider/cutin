# Identity server

Proves which company a client works for, before that client can join. Chain 97 only.

1. `POST /api/identity/start` with `{domain, wallet, mode}` returns a token and the file to publish at `https://<domain>/.well-known/cutin.txt`.
2. `POST /api/identity/confirm` with the token checks the file, seals the company ID for that wallet, and signs it for 15 minutes. The client then calls `join` with the answer.

`mode` is `website` for real companies and `pretend` for made-up ones. Pretend names must end in `.example`, a reserved ending that nobody can own.

Code: [`shared/identity.ts`](../shared/identity.ts) (names, used by browser and server), [`server/`](../server) and [`api/identity/`](../api/identity). Tests: [`test/identity.ts`](../test/identity.ts).

## What it learns and what it doesn't

- It sees the client's domain and wallet during the check. It stores neither and logs neither.
- It never sees an introducer's company name. Introductions are sealed in the introducer's browser.
- The blockchain never shows the domain. But while the file is online, anyone who opens it can see that this company uses CutIn. The client is told to delete it after joining.
- The public file holds only a fingerprint of the token. It does not show the wallet, and a reader of the file cannot finish the check.
- "This company already joined" is said only after the proof, so nobody can ask who the clients are.

## Proof

- **Real join on testnet:** [0xf470b267…](https://testnet.bscscan.com/tx/0xf470b26794427c6bce86b2a007cafdf0c73c894590b791cade3981ebb9bdf3bb) on the main contract, with a pretend company. The first answer took 10.9 s, including Zama's key files.
- The same company was refused the second time, before any gas was paid.
- **Real website:** `cutin-site-check.vercel.app` was refused without the file. With the file, it got a signed answer. That answer was not used to join.
- `example.com`, which has no such file, was refused.
- 28 tests cover wrong, missing, huge and slow files, redirects, private addresses, a changing name server, untrusted certificates, expired tokens, tokens for another wallet or domain, and a real domain sent as "pretend".

## Limits

- The file proves control of a website, not that the person is an employee.
- Redirects are never followed. If `acme.com` redirects, `www.acme.com` is asked directly, and nothing else.
- Every name becomes its main domain, using the Public Suffix List: `pay.acme.com` and `acme.com` are one company, and the file must be on `acme.com`. A company with a second domain can still join again. A shared host that is not on the list would count as one company.
- Request limits are counted in memory. On serverless hosting each running copy counts separately, so this only slows abuse down. A public launch needs a shared counter or the host's firewall limits.
- The server is trusted: with its signer key, someone could sign for any company. The contract cannot replace that key.
- Not yet run on a real host.
