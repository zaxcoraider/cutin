// The website's server on this computer, but on the real BSC testnet: for trying the wallet pages before they go online.
//   npx hardhat run scripts/app-live.ts
// It uses the demo copy of the contract, so test names never slow down real clients. MAIN=1 uses the main contract.
import { createServer } from 'node:http';
import { getAddress } from 'viem';

import { HELPER, PAYOUT, TAG_SECRET } from '../hardhat.config.js';
import { liveHelper } from '../server/helper-live.js';
import { createIdentityServer } from '../server/identity.js';
import { liveConfig } from '../server/live.js';
import { livePayouts } from '../server/payouts-live.js';
import { DEMO, MAIN } from '../shared/contracts.js';
import { secret } from './secret.js';

const isMain = process.env.MAIN === '1';
const contract = getAddress(isMain ? MAIN : DEMO);
const identity = createIdentityServer(
  liveConfig({
    contract,
    signerKey: await secret(isMain ? 'CUTIN_IDENTITY_SIGNER_KEY' : 'CUTIN_DEMO_IDENTITY_SIGNER_KEY'),
    tagSecret: await secret(TAG_SECRET),
  }),
);
process.env.HELPER_KEY = await secret(HELPER); // only inside this process
process.env.PAYOUT_KEY = await secret(PAYOUT);
process.env.CUTIN_ADDRESS = contract;
const help = liveHelper();
const answers: Record<string, ((request: Request) => Promise<Response>) | undefined> = {
  '/api/identity/start': identity.start,
  '/api/identity/confirm': identity.confirm,
  '/api/wallet/help': help,
  '/api/payouts': livePayouts(),
};
createServer((req, res) => {
  void (async () => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const answer = answers[req.url ?? ''];
    if (!answer || req.method !== 'POST') return res.writeHead(404).end();
    const a = await answer(
      new Request(`http://localhost${req.url ?? ''}`, {
        method: 'POST',
        headers: { 'content-type': req.headers['content-type'] ?? '' },
        body: Buffer.concat(chunks).toString(),
      }),
    );
    res.writeHead(a.status, { 'content-type': 'application/json' }).end(await a.text());
  })();
}).listen(Number(process.env.API_PORT ?? 8788), '127.0.0.1', () => {
  console.log(`VITE_CUTIN=${contract}`);
});
await new Promise(() => undefined);
