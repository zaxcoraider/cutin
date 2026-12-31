// The live demo's server on the local simulator, for working on the website. No real network, no real keys.
//   npx hardhat run scripts/demo-local.ts      then `npm run web` or `npm run web:preview` in another window
// SLOW=milliseconds adds a wait to every answer, DOWN=1 answers as if the network were down. Only here, never online.
import { createServer } from 'node:http';

import { setupDemo } from '../test-support/demo.js';

const slow = Number(process.env.SLOW ?? 0);
const { demo } = await setupDemo(Number(process.env.KITS ?? 30));
createServer((req, res) => {
  void (async () => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const name = req.url?.split('/').pop() ?? '';
    const known = name === 'start' || name === 'prepare' || name === 'step' || name === 'open';
    if (!known) return res.writeHead(404).end();
    await new Promise((r) => setTimeout(r, slow));
    const request = new Request(`http://localhost${req.url ?? ''}`, {
      method: 'POST',
      body: Buffer.concat(chunks).toString(),
    });
    const answer = process.env.DOWN ? Response.json({ error: 'NETWORK' }, { status: 503 }) : await demo[name](request);
    res.writeHead(answer.status, { 'content-type': 'application/json' }).end(await answer.text());
  })();
}).listen(8788, '127.0.0.1', () => {
  console.log('Simulated demo server on http://127.0.0.1:8788');
});
await new Promise(() => undefined);
