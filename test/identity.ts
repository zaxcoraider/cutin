// The identity server. The website checks run against a real HTTPS server on this computer; sealing uses the local
// FHEVM simulator. The real network is covered by scripts/identity-live.ts.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join as path } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { type Hex, zeroHash } from 'viem';
import { mnemonicToAccount } from 'viem/accounts';

import { type IdentityConfig, createIdentityServer } from '../server/identity.js';
import { memoryLimiter } from '../server/limits.js';
import { secretsFromEnvironment } from '../server/live.js';
import { checkToken, fileContent, makeCompanyTag, makeToken } from '../server/token.js';
import { type FetchOptions, checkWebsiteFile, isPublicAddress } from '../server/website.js';
import { DomainError, companyId, isPretendCompany, normalizeDomain } from '../shared/identity.js';
import { SERVER, USD, setup } from '../scripts/test-support/cutin.js';

const problemOf = (input: string) => {
  try {
    return normalizeDomain(input);
  } catch (e) {
    return e instanceof DomainError ? e.code : 'other';
  }
};

void describe('company names', () => {
  void it('turns every spelling of a company into one name and one ID', () => {
    const spellings = ['acme.com', ' ACME.com ', 'www.acme.com', 'acme.com.', 'ana@acme.com', 'Ana@WWW.Acme.Com.'];
    for (const s of spellings) assert.equal(normalizeDomain(s), 'acme.com', s);
    assert.equal(new Set(spellings.map(companyId)).size, 1);
    assert.equal(normalizeDomain('münchen.de'), 'xn--mnchen-3ya.de');
    assert.equal(companyId('München.de'), companyId('xn--mnchen-3ya.de'));
    assert.equal(normalizeDomain('www.com'), 'www.com');
  });

  void it('gives different companies different 128-bit IDs, and never changes them', () => {
    assert.notEqual(companyId('acme.com'), companyId('acme.org'));
    assert.notEqual(companyId('one.vercel.app'), companyId('two.vercel.app'));
    // Fixed values. If one changes, introductions that are already sealed stop matching.
    // The second is what scripts/demo-run.ts sealed on testnet.
    assert.ok(companyId('acme.com') < 2n ** 128n);
    assert.equal(companyId('harbor-studio.example').toString(16), '8b536e206453caa3f4ea20950a531b');
  });

  void it('gives the same name when it is run twice, and the same company for every subdomain', () => {
    const same = [
      'acme.com',
      'www.www.acme.com',
      'www.pay.acme.com',
      'pay.acme.com',
      'a.b.c.acme.com',
      'x@eu.acme.com',
    ];
    for (const s of same) assert.equal(normalizeDomain(s), 'acme.com', s);
    const others = ['shop.acme.co.uk', 'www.www.com', 'www.co.uk.com', 'a.harbor.example', 'x.münchen.de', 'www.ck'];
    for (const s of [...same, ...others]) assert.equal(normalizeDomain(normalizeDomain(s)), normalizeDomain(s), s);
    assert.equal(normalizeDomain('shop.acme.co.uk'), 'acme.co.uk');
    assert.equal(normalizeDomain('a.harbor.example'), 'harbor.example');
  });

  void it('keeps companies on shared hosts apart, and refuses the host itself', () => {
    for (const host of ['vercel.app', 'github.io', 'pages.dev', 'web.app', 'myshopify.com']) {
      assert.equal(normalizeDomain(`www.one.${host}`), `one.${host}`);
      assert.notEqual(companyId(`one.${host}`), companyId(`two.${host}`));
      assert.equal(problemOf(host), 'INVALID_DOMAIN', host);
    }
    assert.equal(problemOf('co.uk'), 'INVALID_DOMAIN');
    assert.equal(problemOf('mail.gmail.com'), 'FREE_EMAIL_PROVIDER');
  });

  void it('refuses things that are not a public domain', () => {
    const bad =
      `acme localhost 127.0.0.1 2130706433 0x7f.1 [::1] acme..com -acme.com a_b.com acme.com/x acme.com:80 a@b@acme.com
      @acme.com ac%6de.com printer.local db.internal acme.test x.onion acme.com?x acme.c0m https://acme.com`.split(
        /\s+/,
      );
    for (const s of [...bad, '', ' ', 'ac me.com', 'a'.repeat(64) + '.com', 'a.'.repeat(200) + 'com'])
      assert.equal(problemOf(s), 'INVALID_DOMAIN', s);
  });

  void it('refuses free email providers', () => {
    for (const s of ['ana@gmail.com', 'GMAIL.com', 'yahoo.co.uk', 'hotmail.fr', 'proton.me', 'www.gmail.com'])
      assert.equal(problemOf(s), 'FREE_EMAIL_PROVIDER', s);
    assert.equal(problemOf('yahoo-partners.com'), 'yahoo-partners.com');
  });

  void it('calls only ".example" names pretend', () => {
    assert.ok(isPretendCompany('harbor.example'));
    for (const s of ['example.com', 'harbor.example.com', 'myexample.org']) assert.ok(!isPretendCompany(s), s);
  });
});

void describe('website file', () => {
  const folder = mkdtempSync(path(tmpdir(), 'cutin-test-'));
  const good = fileContent('some token');
  let hits = 0;
  let answer: (res: ServerResponse, host?: string) => void = () => undefined;
  const asked: string[] = [];
  let options: FetchOptions;
  const files = { key: path(folder, 'key.pem'), cert: path(folder, 'cert.pem') };
  execFileSync(
    'openssl',
    `req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=acme.com -addext subjectAltName=DNS:acme.com,DNS:www.acme.com -keyout ${files.key} -out ${files.cert}`.split(
      ' ',
    ),
    { stdio: 'ignore' },
  );
  const cert = readFileSync(files.cert, 'utf8');
  const site = createServer({ key: readFileSync(files.key), cert }, (req, res) => {
    hits++;
    asked.push(req.headers.host?.split(':')[0] ?? '');
    if (req.url === '/.well-known/cutin.txt') answer(res, asked.at(-1));
    else res.writeHead(200).end(good);
  });

  before(async () => {
    await new Promise<void>((ok) => site.listen(0, '127.0.0.1', ok));
    options = {
      resolve: () => Promise.resolve([{ address: '127.0.0.1', family: 4 }]),
      isAllowed: () => true, // only here: the real rule is tested separately below
      port: (site.address() as AddressInfo).port,
      ca: cert,
    };
  });
  after(() => {
    site.closeAllConnections();
    site.close();
    rmSync(folder, { recursive: true }); // made by this test
  });
  const check = (change: FetchOptions = {}, domain = 'acme.com') =>
    checkWebsiteFile(domain, good, { ...options, ...change });

  void it('accepts the exact file, with or without a final line break', async () => {
    for (const end of ['', '\n', '\r\n']) {
      answer = (res) => res.writeHead(200).end(good + end);
      assert.equal(await check(), null);
    }
  });

  void it('refuses a wrong file', async () => {
    for (const text of ['', 'hello', good + 'x', ' ' + good, good + '\n\n', good.toUpperCase(), fileContent('other')]) {
      answer = (res) => res.writeHead(200).end(text);
      assert.equal(await check(), 'FILE_WRONG', JSON.stringify(text));
    }
  });

  void it('refuses a missing file and other error pages, even if their text is right', async () => {
    for (const status of [404, 403, 500, 201, 206]) {
      answer = (res) => res.writeHead(status).end(good);
      assert.equal(await check(), 'FILE_NOT_FOUND', String(status));
    }
  });

  void it('never follows a redirect', async () => {
    for (const status of [301, 302, 307, 308]) {
      answer = (res) => res.writeHead(status, { location: '/copy.txt' }).end(good);
      const before = hits;
      assert.equal(await check(), 'SITE_REDIRECTS');
      assert.equal(hits, before + 2); // acme.com and www.acme.com once each, and never /copy.txt
    }
  });

  void it('asks www.acme.com directly when acme.com redirects', async () => {
    const www = (reply: (res: ServerResponse) => void) => {
      asked.length = 0;
      answer = (res, host) => {
        if (host === 'acme.com') res.writeHead(301, { location: 'https://evil.example/cutin.txt' }).end();
        else reply(res);
      };
    };
    www((res) => res.writeHead(200).end(good));
    assert.equal(await check(), null);
    assert.deepEqual(asked, ['acme.com', 'www.acme.com']);
    www((res) => res.writeHead(200).end('other'));
    assert.equal(await check(), 'FILE_WRONG');
    www((res) => res.writeHead(404).end());
    assert.equal(await check(), 'FILE_NOT_FOUND');
    // The www address gets the same protection against private networks.
    www((res) => res.writeHead(200).end(good));
    const resolve = (name: string) =>
      Promise.resolve([{ address: name.startsWith('www.') ? '10.0.0.1' : '127.0.0.1', family: 4 }]);
    assert.equal(await check({ resolve, isAllowed: (a) => a === '127.0.0.1' }), 'SITE_REDIRECTS');
    assert.deepEqual(asked, ['acme.com']);
    // Without a redirect, nothing else is asked.
    asked.length = 0;
    answer = (res) => res.writeHead(404).end();
    assert.equal(await check(), 'FILE_NOT_FOUND');
    assert.deepEqual(asked, ['acme.com']);
  });

  void it('stops reading a huge file', async () => {
    let sent = 0;
    answer = (res) => {
      res.writeHead(200);
      const more = () => {
        while (!res.destroyed && sent < 200_000_000) {
          sent += 65_536;
          if (!res.write(Buffer.alloc(65_536, 'a'))) {
            res.once('drain', more);
            return;
          }
        }
        res.end();
      };
      more();
    };
    assert.equal(await check(), 'FILE_WRONG');
    assert.ok(sent < 20_000_000, `the site could send ${sent} bytes`);
  });

  void it('gives up on a slow site, also when it sends one byte at a time', async () => {
    answer = () => undefined;
    assert.equal(await check({ timeLimit: 300 }), 'SITE_UNREACHABLE');
    let drip: NodeJS.Timeout | undefined;
    answer = (res) => {
      res.writeHead(200);
      drip = setInterval(() => res.write('a'), 50);
    };
    const start = Date.now();
    assert.equal(await check({ timeLimit: 300 }), 'SITE_UNREACHABLE');
    clearInterval(drip);
    assert.ok(Date.now() - start < 1_500);
    assert.equal(await check({ timeLimit: 300, resolve: () => new Promise(() => undefined) }), 'SITE_UNREACHABLE');
  });

  void it('refuses a certificate that is not trusted or belongs to another name', async () => {
    answer = (res) => res.writeHead(200).end(good);
    assert.equal(await check({ ca: undefined }), 'SITE_UNREACHABLE');
    assert.equal(await check({}, 'other.com'), 'SITE_UNREACHABLE');
  });

  void it('never connects to a private address', async () => {
    answer = (res) => res.writeHead(200).end(good);
    const before = hits;
    const real = { isAllowed: undefined };
    assert.equal(await check(real), 'SITE_UNREACHABLE');
    const mixed = [
      { address: '93.184.215.14', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ];
    // In both orders: with the private address first, a weaker rule would connect to the test site and be caught.
    for (const addresses of [mixed, mixed.toReversed()])
      assert.equal(
        await check({ ...real, timeLimit: 500, resolve: () => Promise.resolve(addresses) }),
        'SITE_UNREACHABLE',
      );
    assert.equal(await check({ ...real, resolve: () => Promise.resolve([]) }), 'SITE_UNREACHABLE');
    assert.equal(hits, before);

    const no = `0.0.0.0 10.1.2.3 100.64.0.1 127.0.0.1 127.9.9.9 169.254.169.254 172.16.0.1 172.31.255.255 192.168.1.1
      198.18.0.1 224.0.0.1 240.0.0.1 255.255.255.255 168.63.129.16 :: ::1 fe80::1 fc00::1 fd00:ec2::254 ff02::1
      ::ffff:127.0.0.1 ::ffff:7f00:1 64:ff9b::7f00:1 2002:7f00:1:: 2001:db8::1 2001:0:1::1 localhost acme.com`;
    for (const a of no.split(/\s+/)) assert.ok(!isPublicAddress(a), a);
    for (const a of ['1.1.1.1', '93.184.215.14', '172.32.0.1', '2606:4700:4700::1111'])
      assert.ok(isPublicAddress(a), a);
  });

  void it('looks the address up once and connects to exactly that one', async () => {
    answer = (res) => res.writeHead(200).end(good);
    let lookups = 0;
    // A hostile name server: a good address first, a different one later.
    const resolve = () => Promise.resolve([{ address: ++lookups === 1 ? '127.0.0.1' : '127.0.0.2', family: 4 }]);
    assert.equal(await check({ resolve }), null);
    assert.equal(lookups, 1);
  });
});

void describe('token and tag', () => {
  const secret = Buffer.alloc(32, 7);
  const subject = { domain: 'acme.com', wallet: '0xAbC', contract: '0x1' };
  const token = makeToken(secret, subject, 1_000);

  void it('works for one domain, wallet and contract, for one hour', () => {
    assert.equal(checkToken(secret, subject, token, 1_000 + 3_600), null);
    assert.equal(checkToken(secret, subject, token, 1_001 + 3_600), 'TOKEN_EXPIRED');
    for (const change of [{ domain: 'b.com' }, { wallet: '0xdef' }, { contract: '0x2' }])
      assert.equal(checkToken(secret, { ...subject, ...change }, token, 1_000), 'TOKEN_INVALID');
    assert.equal(checkToken(Buffer.alloc(32, 8), subject, token, 1_000), 'TOKEN_INVALID');
    const later = token.replace(/^\d+/, '9999999999');
    for (const t of ['', 'x', token + '0', later]) assert.equal(checkToken(secret, subject, t, 1_000), 'TOKEN_INVALID');
  });

  void it('puts neither the token nor the wallet in the public file', () => {
    assert.ok(!fileContent(token).includes(token.split('.')[2]));
    assert.ok(!token.toLowerCase().includes(subject.wallet.toLowerCase()) && !token.includes(subject.domain));
    assert.match(fileContent(token), /^cutin-verification=[0-9a-f]{64}$/);
  });

  void it('makes the same tag for the same company only with the same secret', () => {
    assert.equal(makeCompanyTag(secret, 'acme.com'), makeCompanyTag(secret, 'acme.com'));
    assert.notEqual(makeCompanyTag(secret, 'acme.com'), makeCompanyTag(secret, 'b.com'));
    assert.notEqual(makeCompanyTag(secret, 'acme.com'), makeCompanyTag(Buffer.alloc(32, 8), 'acme.com'));
  });
});

type Answer = {
  status: number;
  token: string;
  file: { url: string; content: string } | null;
} & Partial<Record<'error' | 'encryptedId' | 'proof' | 'companyTag' | 'signature', string>> & {
    pretend?: boolean;
    expiry?: number;
  };
type Body = Record<string, unknown>;

async function world() {
  const w = await setup();
  const signer = mnemonicToAccount('test test test test test test test test test test test junk', {
    addressIndex: SERVER,
  });
  assert.equal(signer.address.toLowerCase(), w.address(SERVER).toLowerCase());
  const website = new Map<string, string>(); // what each website currently publishes
  let time = Number(await w.now());
  let sealed = 0;
  const config: IdentityConfig = {
    chainId: await w.pub.getChainId(),
    contract: w.cutIn.address,
    signer,
    tagSecret: Buffer.alloc(32, 9),
    now: () => time,
    checkWebsite: (domain, expected) =>
      Promise.resolve(website.get(domain) === expected ? null : website.has(domain) ? 'FILE_WRONG' : 'FILE_NOT_FOUND'),
    readChain: async (tag, wallet) => ({
      identitySigner: await w.cutIn.read.identitySigner(),
      companyJoined: await w.cutIn.read.companyTagUsed([tag]),
      walletJoined: await w.cutIn.read.clientOf([wallet]).then(
        () => true,
        () => false,
      ),
    }),
    seal: async (value, wallet) => {
      sealed++;
      const e = await w.fhevm.helpers.encryptUint128({
        value,
        contractAddress: w.cutIn.address,
        userAddress: wallet,
      });
      return { encryptedId: e.externalEuint128, proof: e.inputProof };
    },
  };
  // A new server for every request, like serverless hosting. Only the visitor counter is shared.
  const limiter = memoryLimiter();
  const ask = async (endpoint: 'start' | 'confirm', body: Body | string, ip = '1.1.1.1', change = {}) => {
    const request = new Request(`https://cutin.example/api/identity/${endpoint}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    const res = await createIdentityServer({ ...config, limiter, ...change })[endpoint](request);
    return { ...((await res.json()) as Answer), status: res.status };
  };
  /** The client's browser encrypts who introduced it. Here that is wallet 1. The server never sees it. */
  const joinWith = async (i: number, a: Answer) => {
    const named = await w.fhevm.helpers.encryptAddress({
      value: w.address(1),
      contractAddress: w.cutIn.address,
      userAddress: w.address(i),
    });
    return w.cutIn.write.join(
      [
        ...([a.encryptedId as Hex, a.proof as Hex, named.externalEaddress, named.inputProof] as const),
        ...([a.companyTag as Hex, BigInt(a.expiry ?? 0), a.signature as Hex] as const),
      ],
      w.as(i),
    );
  };
  return { ...w, website, ask, joinWith, sealed: () => sealed, wait: (s: number) => (time += s) };
}

void describe('identity server', () => {
  void it('checks a website, and the signed answer wins the introducer the fee', async () => {
    const w = await world();
    // The introducer seals in their own browser, with the shared function and their own spelling.
    const mine = await w.fhevm.helpers.encryptUint128({
      value: companyId('WWW.Acme.com'),
      contractAddress: w.cutIn.address,
      userAddress: w.address(1),
    });
    await w.cutIn.write.introduce([mine.externalEuint128, mine.inputProof], {
      ...w.as(1),
      value: await w.cutIn.read.depositAmount(),
    });

    const who = { domain: 'someone@acme.com', wallet: w.address(9), mode: 'website' };
    const start = await w.ask('start', who);
    assert.equal(start.file?.url, 'https://acme.com/.well-known/cutin.txt');
    w.website.set('acme.com', start.file.content);
    const answer = await w.ask('confirm', { ...who, token: start.token });
    assert.equal(answer.status, 200, answer.error);
    assert.equal(answer.pretend, false);
    await w.joinWith(9, answer);

    await w.cutIn.write.check([0n, 25n]);
    await w.fund(9);
    await w.pay(9, 1_000n * USD);
    await w.cutIn.write.claim([0n, 0n]);
    assert.equal(await w.balance(1), 40n * USD);
  });

  void it('needs no file for a pretend company, and marks it as pretend', async () => {
    const w = await world();
    const who = { domain: 'harbor.example', wallet: w.address(9), mode: 'pretend' };
    const start = await w.ask('start', who);
    assert.equal(start.file, null);
    const answer = await w.ask('confirm', { ...who, token: start.token });
    assert.equal(answer.pretend, true);
    await w.joinWith(9, answer);
  });

  void it('never lets a real domain skip the website check', async () => {
    const w = await world();
    for (const domain of ['acme.com', 'example.com', 'x.example.com', 'a@acme.com'])
      for (const endpoint of ['start', 'confirm'] as const) {
        const a = await w.ask(endpoint, { domain, wallet: w.address(9), mode: 'pretend', token: 'x' });
        assert.equal(a.error, 'NOT_A_PRETEND_COMPANY', domain);
      }
    // Starting honestly and switching to "pretend" for the second step does not help.
    const who = { domain: 'acme.com', wallet: w.address(9), mode: 'website' };
    const { token } = await w.ask('start', who);
    assert.equal((await w.ask('confirm', { ...who, token, mode: 'pretend' })).error, 'NOT_A_PRETEND_COMPANY');
    assert.equal((await w.ask('confirm', { ...who, token })).error, 'FILE_NOT_FOUND');
    w.website.set('acme.com', 'something else');
    assert.equal((await w.ask('confirm', { ...who, token })).error, 'FILE_WRONG');
    assert.equal(w.sealed(), 0);
  });

  void it('refuses a token for another wallet or domain, and an expired one', async () => {
    const w = await world();
    const who = { domain: 'acme.com', wallet: w.address(9), mode: 'website' };
    const start = await w.ask('start', who);
    w.website.set('acme.com', start.file?.content ?? '');
    w.website.set('b.com', start.file?.content ?? '');
    const ask = (change: Body) => w.ask('confirm', { ...who, token: start.token, ...change });
    assert.equal((await ask({ wallet: w.address(8) })).error, 'TOKEN_INVALID');
    assert.equal((await ask({ domain: 'b.com' })).error, 'TOKEN_INVALID');
    assert.equal((await ask({ token: undefined })).error, 'TOKEN_INVALID');
    w.wait(3_601);
    assert.equal((await ask({})).error, 'TOKEN_EXPIRED');
    assert.equal(w.sealed(), 0);
  });

  void it('gives an answer that only works for the wallet that asked', async () => {
    const w = await world();
    const who = { domain: 'harbor.example', wallet: w.address(9), mode: 'pretend' };
    const answer = await w.ask('confirm', { ...who, token: (await w.ask('start', who)).token });
    await assert.rejects(w.joinWith(8, answer), /WrongSignature/);
    await w.networkHelpers.time.increase(16 * 60);
    await assert.rejects(w.joinWith(9, answer), /SignatureExpired/);
  });

  void it('says a company or wallet has already joined, but only after the proof', async () => {
    const w = await world();
    const claim = async (i: number, domain: string, publish: boolean) => {
      const who = { domain, wallet: w.address(i), mode: 'website' };
      const start = await w.ask('start', who);
      if (publish) w.website.set(domain, start.file?.content ?? '');
      return w.ask('confirm', { ...who, token: start.token });
    };
    await w.joinWith(9, await claim(9, 'acme.com', true));
    assert.equal((await claim(8, 'acme.com', true)).error, 'COMPANY_ALREADY_JOINED');
    assert.equal((await claim(9, 'other.com', true)).error, 'WALLET_ALREADY_JOINED');
    // A stranger asking about a client and about a non-client gets the same answer.
    w.website.clear();
    const [client, nobody] = [await claim(8, 'acme.com', false), await claim(8, 'nobody.com', false)];
    assert.deepEqual(client, nobody);
  });

  void it('does not let a company join again with another spelling or a subdomain', async () => {
    const w = await world();
    const claim = async (i: number, domain: string) => {
      const who = { domain, wallet: w.address(i), mode: 'website' };
      const start = await w.ask('start', who);
      assert.equal(start.file?.url, 'https://acme.com/.well-known/cutin.txt', domain);
      w.website.set('acme.com', start.file.content);
      return w.ask('confirm', { ...who, token: start.token });
    };
    await w.joinWith(9, await claim(9, 'acme.com'));
    for (const domain of ['www.www.acme.com', 'pay.acme.com', 'ana@eu.acme.com'])
      assert.equal((await claim(8, domain)).error, 'COMPANY_ALREADY_JOINED', domain);
    assert.equal(await w.cutIn.read.clientCount(), 1n);
  });

  void it('stops when its key is not the one in the contract', async () => {
    const w = await world();
    const wrong = { signer: mnemonicToAccount('test test test test test test test test test test test junk') };
    const who = { domain: 'harbor.example', wallet: w.address(9), mode: 'pretend' };
    const { token } = await w.ask('start', who);
    const log = console.error;
    console.error = () => undefined;
    const answer = await w.ask('confirm', { ...who, token }, '1.1.1.1', wrong);
    console.error = log;
    assert.equal(answer.error, 'TRY_AGAIN');
    assert.equal(answer.signature, undefined);
  });

  void it('refuses bad requests', async () => {
    const w = await world();
    const ok = { domain: 'acme.com', wallet: w.address(9), mode: 'website' };
    const bad: (Body | string)[] = [
      ...['', '{', 'null', '[]', '"x"', JSON.stringify({ ...ok, pad: 'x'.repeat(3_000) })],
      ...[
        { ...ok, wallet: '0x1' },
        { ...ok, wallet: `0x${'0'.repeat(40)}` },
        { ...ok, mode: 'admin' },
      ],
      ...[
        { ...ok, domain: { toString: 'x' } },
        { ...ok, domain: 5 },
      ],
    ];
    for (const body of bad) assert.equal((await w.ask('start', body)).error, 'BAD_REQUEST', JSON.stringify(body));
    assert.equal((await w.ask('start', { ...ok, domain: 'ana@gmail.com' })).error, 'FREE_EMAIL_PROVIDER');
    assert.equal((await w.ask('start', { ...ok, domain: 'a.example' })).error, 'PRETEND_COMPANY');
    const get = await createIdentityServer({} as IdentityConfig).start(new Request('https://cutin.example'));
    assert.equal(get.status, 405);
  });

  void it('limits requests per address and per wallet', async () => {
    const w = await world();
    const who = (i: number) => ({ domain: 'acme.com', wallet: w.address(i), mode: 'website' });
    for (let n = 0; n < 30; n++) assert.equal((await w.ask('start', who(n % 5), '2.2.2.2')).status, 200);
    assert.equal((await w.ask('start', who(6), '2.2.2.2')).error, 'TOO_MANY_REQUESTS');
    for (let n = 0; n < 30; n++) await w.ask('start', who(7), `3.3.3.${n}`);
    assert.equal((await w.ask('start', who(7), '3.3.3.99')).error, 'TOO_MANY_REQUESTS');
    w.wait(3_601);
    assert.equal((await w.ask('start', who(7), '2.2.2.2')).status, 200);
    // Someone without a valid token cannot use up another wallet's limit.
    for (let n = 0; n < 40; n++) await w.ask('confirm', { ...who(8), token: 'x' }, `4.4.4.${n}`);
    const { token } = await w.ask('start', who(8), '5.5.5.5');
    assert.equal((await w.ask('confirm', { ...who(8), token }, '5.5.5.5')).error, 'FILE_NOT_FOUND');
  });

  void it('never writes a domain, wallet, token or signature to the logs', async () => {
    const w = await world();
    const lines: string[] = [];
    const saved = { out: process.stdout.write.bind(process.stdout), err: process.stderr.write.bind(process.stderr) };
    const catchAll = (chunk: unknown) => {
      lines.push(String(chunk));
      return true;
    };
    process.stdout.write = catchAll;
    process.stderr.write = catchAll;
    const seen: string[] = [];
    try {
      const who = { domain: 'secret-client.example', wallet: w.address(9), mode: 'pretend' };
      const { token } = await w.ask('start', who);
      const answer = await w.ask('confirm', { ...who, token });
      const broken = {
        seal: () => Promise.reject(new Error(`failed for secret-client.example ${token} ${w.address(9)}`)),
      };
      await w.ask('confirm', { ...who, token }, '1.1.1.1', broken);
      await w.ask('confirm', { ...who, domain: 'secret-client.com', mode: 'website', token });
      seen.push('secret-client', token, w.address(9), String(answer.signature), String(answer.companyTag));
    } finally {
      process.stdout.write = saved.out;
      process.stderr.write = saved.err;
    }
    const log = lines.join('').toLowerCase();
    assert.match(log, /identity confirm: error/); // the failure itself is logged
    for (const s of seen) assert.ok(!log.includes(s.toLowerCase()));
  });

  void it('refuses to start with missing, malformed or equal secrets, without showing them', () => {
    const a = `0x${'ab'.repeat(32)}`;
    const good = { IDENTITY_SIGNER_KEY: a, TAG_SECRET: `0x${'cd'.repeat(32)}`, CUTIN_ADDRESS: `0x${'11'.repeat(20)}` };
    assert.ok(secretsFromEnvironment(good));
    for (const change of [
      { TAG_SECRET: a },
      { TAG_SECRET: '' },
      { IDENTITY_SIGNER_KEY: a + 'ff' },
      { CUTIN_ADDRESS: zeroHash },
    ])
      assert.throws(
        () => secretsFromEnvironment({ ...good, ...change }),
        (e: Error) => !e.message.includes('abab') && !e.message.includes('cdcd'),
      );
  });
});
