// Whole runs on the real testnet, with and without private mode, and the numbers for docs/nym-report.md.
//   VITE_SERVER=https://cutin-eight.vercel.app npm run web:build && npm run web:preview     (or BASE=the public website)
//   node scripts/private-run.ts            one run through Nym
//   DIRECT=1 node scripts/private-run.ts   the same without Nym
// WALLET=1 also connects a browser wallet (a pretend one with a fresh key), opens its private wallet, comes back to it
// after a refresh, and moves the cut to the own wallet at the end.
// READ=5 waits 5 seconds before each press, like a person who reads. Those seconds are left out of the times.
// SHORT=1 stops after the introducer's part. OUT=file.json saves the result, without the visitor's real address.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { type Page, chromium } from 'playwright';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const BASE = process.env.BASE ?? 'http://localhost:4173';
const isDirect = process.env.DIRECT === '1';
const isShort = process.env.SHORT === '1';
const hasWallet = process.env.WALLET === '1' && !isDirect;
const own = privateKeyToAccount(generatePrivateKey());
/** What the page asked the pretend wallet. It must never be asked to send anything. */
const asked: string[] = [];
const READING = Number(process.env.READ ?? 0) * 1_000; // a person reads before pressing; not counted as waiting
const PATIENCE = 120_000; // for one step

const cache = `${homedir()}/Library/Caches/ms-playwright/`;
const shell = existsSync(cache) ? readdirSync(cache).find((d) => d.startsWith('chromium-')) : undefined;
const inside = shell && readdirSync(cache + shell).find((d) => d.startsWith('chrome-'));
const app = inside && readdirSync(`${cache}${shell}/${inside}`).find((f) => f.endsWith('.app'));
const executablePath = app && `${cache}${shell}/${inside}/${app}/Contents/MacOS/${app.replace('.app', '')}`;
// The browser's own log of every connection, for pages and for background workers, which Playwright may not see.
const log = `${process.env.TMPDIR ?? '/tmp'}/cutin-net-${String(process.pid)}.json`;
const browser = await chromium.launch({
  executablePath,
  args: [`--log-net-log=${log}`, '--disable-features=AutofillServerCommunication'],
});

const began = Date.now();
const times: Record<string, number> = {};
let last = began;
let reading = 0;
const lap = (what: string) => {
  const now = Date.now();
  times[what] = Math.round((now - last) / 100) / 10;
  console.log(`${what}: ${String(times[what])} s`);
  last = now;
};

/** Direct requests of each page after its private mode was ready. */
const late: string[] = [];
const ready = new Set<Page>();
const errors: string[] = [];
async function person(path: string) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(PATIENCE);
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 250));
  });
  page.on('request', (r) => {
    if (ready.has(page) && /^(https?|wss):/.test(r.url())) late.push(r.url());
  });
  if (hasWallet && path === '/introduce') {
    await page.exposeFunction('walletAnswer', (method: string, params: string[]) => {
      asked.push(method);
      if (/^eth_(requestA|a)ccounts$/.test(method)) return [own.address];
      if (method === 'eth_chainId') return '0x61';
      if (method !== 'eth_signTypedData_v4') return null;
      type Typed = { domain: object; types: Record<string, []>; primaryType: string; message: Record<string, unknown> };
      const { domain, types, primaryType, message } = JSON.parse(params[1]) as Typed;
      delete types.EIP712Domain;
      return own.signTypedData({ domain, types, primaryType, message });
    });
    await page.addInitScript(`{
      const request = async ({ method, params }) => {
        const answer = await window.walletAnswer(method, params ?? []);
        if (answer === null) throw Object.assign(new Error('Refused by the test: ' + method), { code: 4200 });
        return answer;
      };
      const detail = { info: { rdns: 'test.wallet', name: 'Trial Wallet' }, provider: { request, on() {}, removeListener() {} } };
      addEventListener('eip6963:requestProvider', () => dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail })));
    }`);
  }
  if (!isDirect) await page.addInitScript(`localStorage.setItem('cutin:v1:private', 'true')`);
  await page.goto(BASE + path);
  const press = async (name: string | RegExp) => {
    const button = page.getByRole('button', { name, exact: true }).first();
    if (READING) {
      await button.and(page.locator('[aria-disabled="false"], :not([aria-disabled])')).waitFor();
      await page.waitForTimeout(READING);
      last += READING;
      reading += READING;
    }
    await button.click();
  };
  return { page, press };
}
const isOn = async ({ page }: { page: Page }) => {
  if (isDirect) return;
  await page.getByText('Private mode is on').waitFor();
  ready.add(page);
};
const seen = async ({ page }: { page: Page }) =>
  isDirect ? undefined : page.locator('.private p strong').first().textContent();
type Row = { host: string; nym: number; blocked: number; failed: number };
// Text, because this part runs inside the page.
const table = ({ page }: { page: Page }) =>
  page.evaluate<Row[]>(`[...document.querySelectorAll('.private tbody tr')].map((row) => {
    const [host, nym, blocked, failed] = [...row.children].map((cell) => cell.textContent);
    return { host, nym: Number(nym), blocked: Number(blocked), failed: Number(failed) };
  })`);

// The process number keeps runs that start at the same moment apart.
const company = `nym-trial-${String(Date.now()).slice(-7)}-${String(process.pid)}.example`;
const result: Record<string, unknown> = { date: new Date().toISOString(), base: BASE, isDirect, company };
let ok = false;
const ana = await person('/introduce');
let client: Awaited<ReturnType<typeof person>> | undefined;
try {
  await isOn(ana);
  lap('introducer: page and Nym ready');
  const connect = () => ana.press(hasWallet ? 'Use my wallet: Trial Wallet' : 'Make a test wallet here');
  const address = () => ana.page.locator('.wallet [title]').getAttribute('title');
  await connect();
  const first = hasWallet ? await address() : undefined;
  await ana.press('Get free test BNB');
  await ana.page.getByLabel(/website or work/).fill(company);
  await ana.page.getByText(/^Deposit/).waitFor();
  lap('introducer: got test BNB');
  await ana.press('Seal this name');
  await ana.page.locator('.rows strong', { hasText: company }).waitFor();
  lap('introducer: sealed a name');
  result.introducerSeen = await seen(ana);
  if (!isShort) {
    const link = new URL(await ana.page.locator('pre', { hasText: '/client#from=' }).innerText());
    client = await person(`/client${link.hash}`);
    await isOn(client);
    lap('client: page and Nym ready');
    await client.press('Make a test wallet here');
    await client.press('Get free test BNB');
    await client.page.getByLabel('Its website').fill(company);
    lap('client: got test BNB');
    await client.press('Join as this company');
    await client.page.getByRole('button', { name: /Get \$20,000/ }).waitFor();
    lap('client: joined, and our server compared the names');
    await client.press(/Get \$20,000/);
    await client.page.getByLabel(/Amount/).waitFor();
    lap('client: got test dollars');
    await client.press('Pay the firm');
    await client.page
      .getByText(/^(Paid\. We pay everyone|You paid \$10,000\.00)/)
      .first()
      .waitFor();
    lap('client: paid');
    await client.page.getByLabel(/Amount/).waitFor();
    lap('our server paid everyone');
    result.clientSeen = await seen(client);
    if (hasWallet) {
      // Like a person who comes back later: nothing of the key is left in the page, so the wallet signs again.
      ready.delete(ana.page);
      await ana.page.reload();
      await isOn(ana);
      await connect();
      result.isSameWallet = (await address()) === first;
      lap('introducer: came back and signed again');
    }
    await ana.press('Check for new payments');
    // The page has to say what it is doing and what it found, next to the button.
    await ana.page
      .getByText(/^Checking through Nym|^Checking\.|^Checked\. A sealed amount is here/)
      .first()
      .waitFor({ timeout: 2_000 });
    await ana.page.getByText('Checked. A sealed amount is here.').waitFor();
    lap('introducer: checked for new payments');
    await ana.press('Open my balance');
    result.cut = await ana.page.locator('.amount').textContent();
    lap('introducer: opened the cut');
    if (hasWallet) {
      result.isOwnFilledIn = (await ana.page.getByLabel('Address of your own wallet').inputValue()) === own.address;
      await ana.press('Send all of it');
      await ana.page.getByText('Everything was sent to').waitFor();
      lap('introducer: moved the cut to the own wallet');
      result.walletAsked = [...new Set(asked)];
      const onlySigned = asked.every(
        (m) => /accounts$/i.test(m) || m === 'eth_signTypedData_v4' || m === 'eth_chainId',
      );
      result.isWalletFine = result.isSameWallet && result.isOwnFilledIn && onlySigned;
    }
  }
  ok = isShort || (result.cut === '$400.00' && (!hasWallet || result.isWalletFine === true));
} catch (error) {
  console.log(`FAIL ${String(error).split('\n')[0]}`);
  for (const p of [ana, client])
    if (p) console.log('  page:', (await p.page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 1200));
}
if (!isDirect) {
  result.introducerCalls = await table(ana);
  if (client) result.clientCalls = await table(client);
  result.directAfterReady = [...late];
  console.log('direct calls after Nym was ready:', late.length, [...new Set(late)].slice(0, 20));
  // Bypass attempts on purpose: our button, a clean frame, a WebSocket from that frame, and a new worker.
  await ana.page.locator('.private summary').click();
  await ana.press('Try to get around Nym');
  const attempts = await ana.page.evaluate<Record<string, string>>(`(async () => {
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const clean = frame.contentWindow;
    const url = 'https://bsc-testnet-rpc.publicnode.com/';
    const call = await clean.fetch(url, { mode: 'no-cors' }).then(() => 'got out', () => 'blocked');
    const socket = await new Promise((done) => {
      try {
        const s = new clean.WebSocket('wss://bsc-testnet-rpc.publicnode.com');
        s.onopen = () => done('got out');
        s.onerror = () => done('blocked');
      } catch { done('blocked'); }
    });
    const code = "fetch('" + url + "', { mode: 'no-cors' }).then(() => postMessage('got out'), () => postMessage('blocked'))";
    const worker = await new Promise((done) => {
      try {
        const w = new clean.Worker(URL.createObjectURL(new Blob([code])));
        w.onmessage = (e) => done(e.data);
        w.onerror = () => done('blocked');
      } catch { done('blocked'); }
    });
    return { frame: call, socket, worker };
  })()`);
  const button = await ana.page.locator('.private details .status p').innerText(); // waits for the answer
  result.bypass = { button, ...attempts };
  console.log('bypass attempts:', result.bypass);
  console.log('seen by an echo service:', result.introducerSeen, result.clientSeen ?? '');
  console.log('introducer:', result.introducerCalls, 'client:', result.clientCalls ?? '');
}
result.times = times;
result.readingPause = READING / 1000;
result.total = Math.round((Date.now() - began - reading) / 1000);
result.ok = ok;
console.log(
  `${ok ? 'OK' : 'FAIL'}, total ${String(result.total)} s`,
  errors.length ? [...new Set(errors)].slice(0, 12) : '',
);
await browser.close();

// Every host name the browser itself looked up or connected to, in any page or worker.
const net = existsSync(log) ? readFileSync(log, 'utf8') : '';
const hosts = [...new Set([...net.matchAll(/"url":"((?:https|wss):\/\/[^/"]+)/g)].map((m) => m[1]))];
result.browserHosts = hosts;
console.log('hosts in the browser log:', hosts);
if (process.env.OUT) writeFileSync(process.env.OUT, `${JSON.stringify(result, null, 2)}\n`);
process.exit(ok ? 0 : 1);
