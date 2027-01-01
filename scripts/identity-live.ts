// A real join on BSC testnet with an answer from the identity server, through the same functions the host will run.
//   npx hardhat run scripts/identity-live.ts --network bscTestnet --build-profile production
// With DOMAIN=your-site.com in front it checks a real website instead, and sends nothing.
// Secrets come from Hardhat's encrypted keystore and are never printed. Prints the public result only.
import { writeFileSync } from 'node:fs';
import hre, { network } from 'hardhat';
import { configVariable } from 'hardhat/config';
import type { Hex } from 'viem';

import { TAG_SECRET } from '../hardhat.config.js';
import { connect, zama } from '../server/live.js';
import { MAIN } from '../shared/contracts.js';
import { sealable } from '../shared/sealable.js';

const CONTRACT: Hex = MAIN;
const COMPANY = 'phase-one-check.example';
// Not clients of the main contract: Ben for the join, Ana for the website check.
const WALLET = process.env.DOMAIN ? 9 : 10;

const { viem, networkName } = await network.create();
const pub = await viem.getPublicClient();
if (networkName !== 'bscTestnet' || (await pub.getChainId()) !== 97) throw new Error('Only for BSC testnet (97)');
const cutIn = await viem.getContractAt('CutIn', CONTRACT);
const wallets = await viem.getWalletClients();
const wallet = wallets[WALLET].account.address;

const secret = (name: string) =>
  hre.hooks.runHandlerChain('configurationVariables', 'fetchValue', [configVariable(name)], () =>
    Promise.reject(new Error(`${name} is not in the keystore`)),
  );
process.env.IDENTITY_SIGNER_KEY = await secret('CUTIN_IDENTITY_SIGNER_KEY');
process.env.TAG_SECRET = await secret(TAG_SECRET);
process.env.CUTIN_ADDRESS = CONTRACT;
const endpoints = {
  start: await import('../api/identity/start.js'),
  confirm: await import('../api/identity/confirm.js'),
};

// Everything the server writes is collected and searched for the visitor's data at the end.
const logged: string[] = [];
type Answer = { error?: string } & Partial<
  Record<'token' | 'encryptedId' | 'proof' | 'companyTag' | 'signature', Hex>
> & {
    expiry?: number;
    file?: { url: string; content: string } | null;
  };
const ask = async (endpoint: 'start' | 'confirm', body: object) => {
  const saved = [process.stdout.write.bind(process.stdout), process.stderr.write.bind(process.stderr)] as const;
  const collect = (chunk: unknown) => logged.push(String(chunk)) > 0;
  process.stdout.write = collect;
  process.stderr.write = collect;
  const start = Date.now();
  try {
    const request = new Request(`https://cutin.example/api/identity/${endpoint}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const res = await endpoints[endpoint].POST(request);
    return { ...((await res.json()) as Answer), status: res.status, seconds: (Date.now() - start) / 1000 };
  } finally {
    process.stdout.write = saved[0];
    process.stderr.write = saved[1];
  }
};
const failures: string[] = [];
const check = (what: string, ok: boolean, got: unknown) => {
  console.log(`  ${ok ? 'ok ' : 'BAD'} ${what}: ${String(got)}`);
  if (!ok) failures.push(what);
};

/** DOMAIN=your-site.com: shows the file to publish, then waits for it. Sends no transaction. */
async function checkWebsite(domain: string) {
  const who = { domain, wallet, mode: 'website' };
  const { token, file, error } = await ask('start', who);
  if (!file) throw new Error(error ?? 'no file');
  console.log(`  publish ${file.url} with exactly this text:\n${file.content}`);
  let answer = await ask('confirm', { ...who, token });
  check('refused before the file is there', answer.status === 422, answer.error);
  for (let n = 0; n < 18 && answer.status === 422; n++) {
    await new Promise((r) => setTimeout(r, 25_000)); // the server allows 20 tries per hour
    answer = await ask('confirm', { ...who, token });
  }
  check('accepted with the file', answer.status === 200 && Boolean(answer.signature), answer.error ?? 'signed');
  const log = logged.join('').toLowerCase();
  check('server logs do not hold the domain', !log.includes(domain.toLowerCase()), `${log.length} characters logged`);
  process.exit(failures.length ? 1 : 0);
}

try {
  if (process.env.DOMAIN) await checkWebsite(process.env.DOMAIN);

  console.log('A real website without our file is refused');
  const real = { domain: 'example.com', wallet, mode: 'website' };
  const refused = await ask('confirm', { ...real, token: (await ask('start', real)).token });
  check('example.com', refused.status === 422, refused.error);

  console.log('A pretend company joins the main contract');
  const who = { domain: COMPANY, wallet, mode: 'pretend' };
  const { token } = await ask('start', who);
  const a = await ask('confirm', { ...who, token });
  const { encryptedId, proof, companyTag, expiry, signature } = a;
  if (a.error === 'COMPANY_ALREADY_JOINED') console.log('  already done in an earlier run');
  else {
    if (!encryptedId || !proof || !companyTag || !expiry || !signature) throw new Error(a.error ?? 'no answer');
    console.log(`  the server answered in ${a.seconds.toFixed(1)} s (first call, includes Zama's key files)`);
    // A visitor's browser encrypts who introduced them. Here: nobody.
    const named = await zama(connect()).encrypt({
      values: [sealable(0n, 'eaddress')],
      contractAddress: CONTRACT,
      userAddress: wallet,
    });
    const args = [
      ...([encryptedId, proof, named.encryptedValues[0], named.inputProof] as const),
      ...([companyTag, BigInt(expiry), signature] as const),
    ] as const;
    const account = wallets[WALLET].account;
    const gas = ((await cutIn.estimateGas.join(args, { account })) * 12n) / 10n;
    const hash = await cutIn.write.join(args, { account, gas });
    console.log(`  sent ${hash}`);
    const receipt = await pub.waitForTransactionReceipt({ hash, pollingInterval: 500 });
    check('join', receipt.status === 'success', `${receipt.status}, gas ${receipt.gasUsed}`);
    const at = { blockNumber: receipt.blockNumber };
    const client = await cutIn.read.clientOf([wallet], at);
    const file = 'deployments-public/bsc-testnet-identity.json';
    const saved = { contract: CONTRACT, company: COMPANY, pretend: true, wallet, client: String(client), hash };
    writeFileSync(
      file,
      JSON.stringify({ ...saved, gas: String(receipt.gasUsed), serverSeconds: a.seconds }, null, 2) + '\n',
    );
    check('the contract knows the client', await cutIn.read.companyTagUsed([companyTag], at), `client ${client}`);
  }

  console.log('The same company cannot join twice, and the server says so before any gas is paid');
  const again = await ask('confirm', { ...who, token });
  check(
    'second try',
    again.error === 'COMPANY_ALREADY_JOINED',
    `${again.error ?? ''} in ${again.seconds.toFixed(1)} s`,
  );

  const log = logged.join('').toLowerCase();
  const secrets = [process.env.IDENTITY_SIGNER_KEY, process.env.TAG_SECRET].map((s) => s.toLowerCase().slice(2));
  const personal = [COMPANY, 'example.com', wallet, token ?? '-', signature ?? '-', ...secrets].map((s) =>
    s.toLowerCase(),
  );
  check(
    'server logs hold no domain, wallet, token, signature or secret',
    !personal.some((p) => log.includes(p)),
    `${log.length} characters logged`,
  );
} catch (e) {
  console.error('STOPPED', e);
  process.exit(1); // the SDK keeps worker threads alive
}
console.log(failures.length ? `FAILED: ${failures.join(', ')}` : 'All checks passed');
process.exit(failures.length ? 1 : 0);
