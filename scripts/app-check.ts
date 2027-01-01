// Three people in three separate browsers use the wallet pages: an introducer, a client and the firm.
//   1. npx hardhat run scripts/app-local.ts          (or a real build, see docs/own-wallet.md)
//   2. build the website with the settings it prints, then `npm run web:preview`
//   3. node scripts/app-check.ts
// It refreshes in bad moments and reads everything the introducer's browser sends.
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { type Browser, type Page, chromium } from 'playwright';
import { type Hex, createPublicClient, http, isHex, keccak256 } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const BASE = process.env.BASE ?? 'http://localhost:4173';
const SHOTS = process.env.SHOTS;
/** Hardhat's public test keys number 0 (the firm) and 12 (a second client wallet). Worth nothing anywhere. */
const FIRM_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const OTHER_KEY = '0xa267530f49f8280200edf313ee7af6b827f2a8bce2897751d06a843f644967b1';

let failed = 0;
const check = (what: string, ok: boolean, more = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok || !more ? '' : `: ${more}`}`);
};
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

/** A stand-in for MetaMask that signs with a public test key. `behave` can refuse, or be on another network. */
type Behave = { refuse: boolean; chainId: number; replace?: 'cancel' | 'speed up'; first: number };
async function giveWallet(page: Page, key: Hex, behave: Behave) {
  const account = privateKeyToAccount(key);
  const url = `${BASE}/api/sim/rpc`;
  const reader = createPublicClient({ transport: http(url) });
  await page.exposeFunction('walletAsk', async (method: string, params: unknown[]) => {
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return { ok: [account.address] };
    if (method === 'eth_chainId') return { ok: `0x${behave.chainId.toString(16)}` };
    if (method === 'wallet_switchEthereumChain') {
      behave.chainId = Number((params[0] as { chainId: string }).chainId);
      return { ok: null };
    }
    if (method === 'eth_sendTransaction') {
      if (behave.refuse) return { code: 4001, message: 'User rejected the request.' };
      const { to, data, value, gas } = params[0] as Record<string, Hex>;
      const chainId = behave.chainId;
      const nonce = await reader.getTransactionCount({ address: account.address });
      const gasPrice = await reader.getGasPrice();
      const tx = {
        type: 'legacy',
        chainId,
        nonce,
        gasPrice,
        to,
        data,
        value: BigInt(value),
        gas: BigInt(gas),
      } as const;
      try {
        const serializedTransaction = await account.signTransaction(tx);
        if (behave.replace && behave.first-- <= 0) {
          // The visitor presses "cancel" or "speed up" in the wallet: another transaction takes its number.
          const other = behave.replace === 'cancel' ? { to: account.address, data: '0x', value: 0n } : {};
          const signed = await account.signTransaction({ ...tx, ...other, gasPrice: gasPrice * 2n } as typeof tx);
          await reader.sendRawTransaction({ serializedTransaction: signed });
          return { ok: keccak256(serializedTransaction) }; // the page is told about the first one only
        }
        return { ok: await reader.sendRawTransaction({ serializedTransaction }) };
      } catch (error) {
        console.log(`  test wallet: ${String(error).slice(0, 600)}`);
        return { code: -32000, message: 'The test wallet failed' };
      }
    }
    return { code: 4200, message: `Not supported: ${method}` };
  });
  // Text, because this part runs inside the page.
  await page.addInitScript(`{
    const provider = {
      request: async ({ method, params }) => {
        const a = await walletAsk(method, params ?? []);
        if ('code' in a) throw Object.assign(new Error(a.message), { code: a.code });
        return a.ok;
      },
      on: () => undefined,
      removeListener: () => undefined,
    };
    const info = { uuid: '1', name: 'Test Fox', icon: '', rdns: 'fox.test' };
    const say = () => dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info, provider } }));
    addEventListener('eip6963:requestProvider', say);
  }`);
}

const problems: string[] = [];
async function person(browser: Browser, width = 1200) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(Number(process.env.WAIT ?? 15_000));
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/status of (4|5)\d\d/.test(m.text())) problems.push(m.text());
  });
  const press = (name: string | RegExp) => page.getByRole('button', { name, exact: true }).first().click();
  const sees = (text: string | RegExp) => page.getByText(text).first().waitFor();
  const shot = async (name: string) => {
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
  };
  return { context, page, press, sees, shot };
}

// Playwright's own browser, or whichever version is already on this computer.
const cache = `${homedir()}/Library/Caches/ms-playwright`;
const known = existsSync(cache) ? readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)) : [];
const paths = known.flatMap((d) =>
  readdirSync(`${cache}/${d}`).flatMap((a) =>
    a.startsWith('chrome-mac')
      ? readdirSync(`${cache}/${d}/${a}`)
          .filter((x) => x.endsWith('.app'))
          .map((x) => `${cache}/${d}/${a}/${x}/Contents/MacOS/${x.replace('.app', '')}`)
      : [],
  ),
);
const browser = await chromium.launch(existsSync(chromium.executablePath()) ? {} : { executablePath: paths.at(-1) });

try {
  const company = `harbor-studio-${String(Date.now()).slice(-6)}.example`;
  const label = company.split('.')[0];

  // ---------------------------------------------------------------- the introducer
  const ana = await person(browser);
  const sent: string[] = [];
  ana.page.on('request', (r) => sent.push(`${r.url()} ${JSON.stringify(r.headers())} ${r.postData() ?? ''}`));
  await ana.page.goto(`${BASE}/introduce`);
  await ana.shot('introduce-start');
  await ana.press('Make a test wallet here');
  await ana.press('Get free test BNB');
  const domain = ana.page.getByLabel("The company's website or work email");
  await domain.fill('someone@gmail.com');
  await ana.sees('Anyone can have an address there');
  await domain.fill('not a name');
  await ana.sees('That is not a website name');
  await domain.fill(`ana@WWW.${company.toUpperCase()}`);
  await ana.sees(`Will be sealed as ${company}, a pretend company.`);
  await ana.press('Seal this name');
  await ana.page.getByText(/Saving the sealed name/).waitFor();
  await ana.page.reload(); // in the middle of sending
  await ana.page.locator('.rows strong', { hasText: company }).waitFor();
  check('a refresh while sealing keeps the name', true);
  check('it was sealed only once', (await ana.page.locator('.rows li').count()) === 1);
  await domain.fill(company);
  await ana.sees('You already sealed this name');
  await ana.press('Get more');
  await ana.page.getByRole('button', { name: 'Get more', exact: true }).waitFor({ state: 'detached' });
  await domain.fill('pine-and-co.example');
  await ana.press('Seal this name');
  await ana.sees('pine-and-co.example is sealed.');
  check('a second name can be sealed', (await ana.page.locator('.rows li').count()) === 2);
  await ana.shot('introduce');
  const words = [label, 'pine-and-co', Buffer.from(label).toString('hex'), Buffer.from(label).toString('base64')];
  const leaks = sent.filter((s) => words.some((w) => s.toLowerCase().includes(w.toLowerCase())));
  const simulated = sent.some((s) => s.includes('/api/sim/'));
  check(`no company name in ${String(sent.length)} requests from the introducer`, leaks.length === 0, leaks[0]);

  await ana.sees("Waiting for your client. Don't tell the firm yet.");
  const link = await ana.page.locator('pre', { hasText: '/client#from=' }).innerText();
  const wallet = link.split('#from=')[1];
  check('her link carries her wallet after the # sign', /\/client#from=0x[0-9a-fA-F]{40}$/.test(link), link);

  // ---------------------------------------------------------------- the client, in another browser
  const client = await person(browser);
  const toServer: string[] = [];
  client.page.on('request', (r) => {
    // Everything except the local simulator, which stands in for the blockchain and for Zama.
    if (!r.url().includes('/api/sim/'))
      toServer.push(`${r.url()} ${JSON.stringify(r.headers())} ${r.postData() ?? ''}`);
  });
  await client.page.goto(link.replace(/^https?:\/\/[^/]+/, BASE).slice(0, -1)); // one letter is missing
  await client.press('Make a test wallet here');
  await client.press('Get free test BNB');
  await client.sees('The link you opened is damaged.');
  await client.press('Join as this company');
  await client.sees('Choose who introduced you first.');
  check('a damaged link names nobody', true);
  await client.page.goto('about:blank');
  await client.page.goto(link.replace(/^https?:\/\/[^/]+/, BASE));
  await client.sees('Who sent me the link');
  check('the link leaves the address bar', !client.page.url().includes('#'), client.page.url());
  await client.sees('Which company are you?');
  await client.page.getByLabel('My real company').check();
  await client.page.getByLabel('Its website').fill('example.com');
  await client.press('Prove this company');
  await client.sees('https://example.com/.well-known/cutin.txt');
  await client.page.reload();
  await client.sees('https://example.com/.well-known/cutin.txt');
  check('a refresh keeps the website proof', true);
  await client.shot('client-proof');
  await client.press('Use another company');
  await client.page.getByLabel('A pretend company').check();
  await client.page.getByLabel('Its website').fill(company);
  await client.page.getByLabel('Nobody').check();
  await client.press('Join as this company');
  await client.sees('Tick the box under "Nobody" first.');
  check('"Nobody" has to be confirmed', true);
  await client.page.getByLabel('Who sent me the link').check();
  await client.shot('client-join');
  await client.press('Join as this company');
  await client.sees('Get test dollars'); // our server compared the names, without another press
  check('the names are compared without another press', true);
  await client.press(/Get \$20,000/);
  for (const text of ['10,50', '1e4', '0x10']) {
    await client.page.getByLabel('Amount in test dollars').fill(text);
    await client.press('Pay the firm');
    await client.page.locator('.problem', { hasText: 'Type a plain amount' }).waitFor();
  }
  check('unclear amounts are refused', true);
  await client.page.getByLabel('Amount in test dollars').fill('50,000');
  await client.press('Pay the firm');
  await client.sees("You have $20,000.00, so you can't pay $50,000.00.");
  check('it warns when the balance is too low', true);
  await client.press('Get more test dollars');
  await client.page.getByRole('button', { name: 'Get more test dollars' }).waitFor({ state: 'detached' });
  await client.page.getByLabel('Amount in test dollars').fill('10,000');
  check('it shows the exact amount', (await client.page.getByText('You will pay exactly $10,000.00.').count()) === 1);
  await client.shot('client-pay');
  await client.press('Pay the firm');
  // Refresh while the payment is on its way: written down in this browser, not confirmed yet.
  const isSent = () =>
    client.page.evaluate<boolean>(
      `Object.keys(localStorage).some((k) => k.includes('sending:') && localStorage.getItem(k).includes('"pay"'))`,
    );
  for (const start = Date.now(); !(await isSent());)
    if (Date.now() - start > 9_000) throw new Error('Nothing was sent');
  // The visitor leaves while the payment is on its way. Our server pays everyone alone.
  await new Promise((r) => setTimeout(r, 300)); // long enough to send it, too short for the answer
  await client.page.goto('about:blank');
  await new Promise((r) => setTimeout(r, 4_000));
  const others: string[] = [];
  client.page.on('request', (r) => r.url().endsWith('/api/payouts') && others.push(r.url()));
  await client.page.goto(`${BASE}/client`);
  await client.page.getByLabel('Amount in test dollars').waitFor(); // our server paid everyone
  check('our server pays everyone while the page is closed', others.length === 0);
  await client.page.getByRole('button', { name: 'Open' }).first().click();
  await client.page.locator('.rows strong').first().waitFor();
  const left = await client.page.locator('.rows strong').first().textContent();
  check('a refresh while paying pays once, and 1% comes back', left === '$30,100.00', String(left));
  await client.shot('client-paid');
  const leaked = toServer.filter((r) => r.toLowerCase().includes(wallet.slice(2).toLowerCase()));
  check(
    `who introduced them is in none of ${String(toServer.length)} requests to our server`,
    leaked.length === 0,
    leaked[0],
  );
  const back = await client.page.locator('pre', { hasText: '/introduce#client=' }).innerText();

  // ---------------------------------------------------------------- the introducer opens the client's link
  await ana.page.goto('about:blank');
  await ana.page.goto(back.replace(/^https?:\/\/[^/]+/, BASE));
  await ana.press('Did they confirm me?');
  await ana.sees('Your client confirmed you');
  check('the introducer sees that the client named them', true);
  await ana.shot('introduce-confirmed');

  // ---------------------------------------------------------------- back to the introducer
  await ana.press('Check for new payments');
  await ana.press('Open my balance');
  const cut = await ana.page.locator('.amount').textContent();
  check('the introducer got 4%', cut === '$400.00', String(cut));
  await ana.shot('introduce-paid');

  if (simulated) {
    // -------------------------------------------------------------- the firm, with a browser wallet
    const firm = await person(browser);
    const behave: Behave = { refuse: true, chainId: 1, first: 0 };
    await giveWallet(firm.page, isHex(FIRM_KEY) ? FIRM_KEY : '0x', behave);
    await firm.page.goto(`${BASE}/firm`);
    await firm.sees('Joined as a client');
    await firm.press('Use my wallet: Test Fox');
    await firm.sees('Your wallet is on another network');
    await firm.press(/Switch to/);
    await firm.press('Withdraw everything');
    await firm.sees('You said no in your wallet');
    check('wrong network and a refusal are explained', true);
    behave.refuse = false;
    await firm.page.getByRole('button', { name: 'Open' }).first().click();
    await firm.sees('$9,500.00');
    check('the firm sees 95%', true);
    await firm.shot('firm');
    await firm.press('Withdraw everything');
    await firm.sees('Withdrawn.');

    // -------------------------------------------------------------- a second wallet of the client
    const other = await person(browser);
    const fox: Behave = { refuse: false, chainId: 31337, first: 0 };
    await giveWallet(other.page, isHex(OTHER_KEY) ? OTHER_KEY : '0x', fox);
    const address = privateKeyToAccount(OTHER_KEY).address;
    const offer = async () => {
      await client.page.getByLabel('Address of the other wallet').fill(address);
      await client.press('Offer to add it');
      await client.sees('Waiting for it to accept');
    };
    await offer();
    await client.press('Take back');
    await client.sees('Offer gone.');
    await offer();
    await other.page.goto(`${BASE}/client`);
    await other.press('Use my wallet: Test Fox');
    await other.press('Accept');
    await other.press(/Get \$20,000/);
    fox.refuse = true;
    await other.press('Pay the firm');
    await other.sees('You said no in your wallet');
    const saysPaid = await other.page.getByText('Paid. We pay').count();
    check('a refused payment does not count as paid', saysPaid === 0);
    fox.refuse = false;
    fox.replace = 'cancel';
    const cancelled = async (first: number) => {
      fox.first = first; // how many go through before one is cancelled
      await other.press('Pay the firm');
      await other.sees('That transaction was cancelled or replaced in your wallet');
    };
    await cancelled(0);
    check('a cancelled permission can be given again', true);
    await cancelled(1);
    const stillUnpaid = (await other.page.getByText('Paid. We pay').count()) === 0;
    check('a payment cancelled in the wallet can be tried again', stillUnpaid);
    fox.replace = 'speed up';
    fox.first = 0;
    // Our server is down this time, so the page offers its own button, for everyone.
    await other.page.route('**/api/payouts', (r) => r.fulfill({ status: 503, body: '{"error":"EMPTY"}' }));
    await other.press('Pay the firm');
    await other.sees('Paid. We pay');
    check('a payment sped up in the wallet counts once', true);
    fox.replace = undefined;
    await other.press('Pay everyone myself');
    await other.page.getByLabel('Amount in test dollars').waitFor();
    check('the visitor can pay everyone when our server is down', true);
    await other.page.unroute('**/api/payouts');
    await ana.press('Check for new payments');
    await ana.press('Open my balance');
    const both = await ana.page.locator('.amount').textContent();
    check("a second wallet's payment counts too", both === '$800.00', String(both));

    // -------------------------------------------------------------- the page closes while the wallet is asking
    const keys = await ana.page.evaluate<string[]>('Object.keys(localStorage)');
    const contract = /names:(0x[0-9a-f]{40}):0x[0-9a-f]{40}$/.exec(keys.find((k) => k.includes('names:')) ?? '')?.[1];
    check('saved names belong to one contract', contract !== undefined, keys.join(' '));
    await other.page.evaluate(
      (key) => {
        localStorage.setItem(key, JSON.stringify({ kind: 'pay', nonce: 1 }));
      },
      `cutin:v1:sending:${contract ?? ''}:${address.toLowerCase()}`,
    );
    await other.page.reload();
    await other.sees('Check your wallet first');
    await other.press('I checked, continue');
    await other.page.getByLabel('Amount in test dollars').waitFor();
    check('a page closed during a wallet question asks to check first', true);

    // -------------------------------------------------------------- a client that names nobody
    const quiet = await person(browser);
    const secret = `pine-and-co.example`;
    await quiet.page.goto(`${BASE}/client`);
    await quiet.press('Make a test wallet here');
    await quiet.press('Get free test BNB');
    await quiet.page.getByLabel('Its website').fill(secret);
    await quiet.page.getByLabel('Nobody').check();
    await quiet.page.getByLabel(/I know that I can't change this later/).check();
    await quiet.press('Join as this company');
    await quiet.press(/Get \$20,000/);
    const second = await quiet.page.locator('pre', { hasText: '/introduce#client=' }).innerText();
    await ana.page.goto('about:blank');
    await ana.page.goto(second.replace(/^https?:\/\/[^/]+/, BASE));
    await ana.press('Did they confirm me?');
    await ana.sees('This client joined but did not confirm you.');
    check('the introducer is told clearly when a client did not name them', true);
    await ana.shot('introduce-not-confirmed');

    // -------------------------------------------------------------- 90 days later
    await fetch(`${BASE}/api/sim/later`, { method: 'POST', body: String(91 * 86_400) });
    await ana.page.clock.setFixedTime(Date.now() + 92 * 86_400_000);
    await ana.page.reload();
    await ana.press('Get deposit back');
    await ana.sees('Your deposit is back');
    check('the deposit comes back after 90 days', true);
  }
} catch (error) {
  failed++;
  console.log(`FAIL ${error instanceof Error ? error.message.split('\n').slice(0, 6).join(' | ') : String(error)}`);
  let n = 0;
  for (const context of browser.contexts())
    for (const page of context.pages()) {
      const file = `${SHOTS ?? '.'}/stuck-${String(++n)}.png`;
      if (SHOTS) await page.screenshot({ path: file, fullPage: true }).catch(() => undefined);
      console.log(
        `  page ${String(n)}: ${(await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 700)}`,
      );
    }
}
check('no errors in the browser', problems.length === 0, problems.slice(0, 3).join(' | '));
await browser.close();
process.exit(failed ? 1 : 0);
