// Private mode. Every network call of this page goes through Nym, so the services it reaches see one of Nym's shared
// exits instead of the visitor's internet address. There is no way back to a direct call: without Nym, calls fail.
// Based on web/wallet/nym.js from our earlier project SameTray (https://github.com/zaxcoraider/sametray).
//
// Not covered, because a web page cannot do it: loading the page itself, Zama's public key files (loaded openly before
// Nym starts, the same for everyone) and browser wallets, which use their own connection.
import { CUTIN, RPCS, SIMULATED } from './config.js';
import { type Bypass, tryDirect } from '../../../shared/bypass.js';
import { load, save } from './store.js';

const KEY = 'private';
/** Fixed while the page is open, so that no call can be made before the choice. */
export const PRIVATE =
  !SIMULATED && /^\/(introduce|client)(\.html)?$/.test(location.pathname) && load<boolean>(KEY) === true;
/** Starts the page again, because what the browser blocks for private mode stays blocked until then. */
export function setPrivate(on: boolean) {
  if (save(KEY, on ? true : undefined)) location.reload();
}

const KEY_LIST = 'https://relayer.testnet.zama.org/v2/keyurl';
const SEPOLIA = 'https://ethereum-sepolia-rpc.publicnode.com'; // Zama's SDK checks its keys there
const NODES = new Set([...RPCS, SEPOLIA].map((url) => new URL(url).host));
const ECHO = 'https://api.ipify.org'; // tells a visitor which address it sees
/** Nym cannot reach a test server on this computer, so a local build names the public one. */
const SERVER = (import.meta.env as Record<string, string | undefined>).VITE_SERVER ?? location.origin;

const native = window.fetch.bind(window);
/** Public files that were loaded openly before Nym started. */
const files = new Map<string, ArrayBuffer>();

export type Route = { host: string; nym: number; blocked: number; failed: number; ms: number[] };
const routes = new Map<string, Route>();
const watchers = new Set<() => void>();
let lastAnswer = Date.now();
let unanswered = 0;
/** Nym's route can die while the page is open. Nothing comes back then, whichever service is asked. */
export const isRouteLost = () => unanswered > 1 && Date.now() - lastAnswer > 20_000;
function count(host: string, how: 'nym' | 'blocked' | 'failed', ms?: number) {
  const route = routes.get(host) ?? { host, nym: 0, blocked: 0, failed: 0, ms: [] };
  const next = { ...route, [how]: route[how] + 1, ms: ms === undefined ? route.ms : [...route.ms, ms] };
  routes.set(host, next);
  if (how === 'nym') [lastAnswer, unanswered] = [Date.now(), 0];
  if (how === 'failed') unanswered++;
  for (const tell of watchers) tell();
}
/** Every service this page called since private mode started. */
export const routesSoFar = () => [...routes.values()];
export function watchRoutes(tell: () => void) {
  watchers.add(tell);
  return () => {
    watchers.delete(tell);
  };
}

let mixFetch: typeof fetch | undefined;
let open: () => void;
let fail: (error: unknown) => void;
const tunnel = new Promise<void>((yes, no) => {
  open = yes;
  fail = no;
});
tunnel.catch(() => undefined); // shown by `startPrivate`

const within = <T>(ms: number, work: Promise<T>) => {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, no) => {
    timer = setTimeout(() => {
      no(new Error('No answer through Nym in time'));
    }, ms);
  });
  return Promise.race([work, late]).finally(() => {
    clearTimeout(timer);
  });
};

// Encrypted values are about 40 KB, and Nym sends at a steady pace. Two at once slow each other down, and a call that we
// give up on keeps going inside Nym. So big ones wait their turn and get plenty of time.
const BIG = 10_000;
let line: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = line.then(work, work);
  line = mine.catch(() => undefined);
  return mine;
}

/** Takes the place of `fetch`. Time limits are our own: callers' limits are made for direct calls. */
async function routed(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  if (input instanceof Request) throw new TypeError('This kind of call cannot go through Nym');
  const asked = new URL(input, location.href);
  if (asked.protocol === 'data:' || asked.protocol === 'blob:') return native(asked, init); // stays on this device
  const file = files.get(asked.href);
  if (file) return new Response(file.slice(0));
  const isOurs = asked.origin === location.origin;
  const url = isOurs ? new URL(asked.pathname + asked.search, SERVER) : asked;
  if (url.protocol !== 'https:') throw new TypeError('Only https can go through Nym');
  await tunnel;
  const go = mixFetch;
  if (!go) throw new Error('Nym is not ready');

  const { body } = init;
  const size = typeof body === 'string' ? body.length : ((body as ArrayBuffer | null | undefined)?.byteLength ?? 0);
  const isBig = size > BIG;
  // Asking again is safe. A signed transaction counts only once, and our server gives no money to a wallet that has some.
  const isKnown = (routes.get(url.host)?.nym ?? 0) > 0;
  // Reading BNB Chain took 2.5 seconds at most on a good route. A longer silence means a stuck one, and asking again helps.
  const isQuick = isKnown && !isBig && NODES.has(url.host);
  const limit = isOurs ? 60_000 : isBig ? 90_000 : isQuick ? 8_000 : isKnown ? 20_000 : 40_000;
  for (let left = isOurs || isBig ? 2 : isQuick ? 5 : 3; ; left--) {
    try {
      const call = async () => {
        const start = performance.now();
        const answer = await within(limit, go(url.href, { ...init, signal: undefined }));
        count(url.host, 'nym', Math.round(performance.now() - start));
        return answer;
      };
      return await (isBig ? inTurn(call) : call());
    } catch (error) {
      count(url.host, 'failed');
      if (left === 1) throw new Error('No answer through Nym', { cause: error });
    }
  }
}

/** First lock, in our own code: anything that is not `fetch` is refused. */
function guard() {
  window.fetch = routed;
  const refuse = (url: string | URL): never => {
    count(new URL(url, location.href).host, 'blocked');
    throw new Error('Blocked: this call would have shown your internet address');
  };
  XMLHttpRequest.prototype.open = (_: string, url: string | URL) => refuse(url);
  navigator.sendBeacon = (url) => refuse(url);
  const refuseNew = (name: string) =>
    function (url: unknown) {
      refuse(typeof url === 'string' || url instanceof URL ? url : `https://${name}.invalid`);
    };
  for (const name of ['WebSocket', 'EventSource', 'RTCPeerConnection', 'WebTransport'])
    Object.assign(window, { [name]: refuseNew(name.toLowerCase()) });
}
/**
 * Second lock, in the browser: from here on it refuses every direct call of this page and of workers it starts later.
 * Nym's own worker started earlier and keeps the site's wider policy, so only it can still reach Nym's entry points.
 */
function lock() {
  document.addEventListener('securitypolicyviolation', (e) => {
    if (e.effectiveDirective !== 'connect-src') return;
    if (/^(https|wss):/.test(e.blockedURI)) count(new URL(e.blockedURI).host, 'blocked'); // `data:` never leaves
  });
  const meta = document.createElement('meta');
  meta.httpEquiv = 'Content-Security-Policy';
  meta.content = `connect-src data: blob:; worker-src blob:`;
  document.head.append(meta);
}
if (PRIVATE) guard(); // before anything else on the page can make a call; calls wait until Nym is ready

async function loadFiles() {
  const get = async (url: string) => {
    const answer = await native(url);
    if (!answer.ok) throw new Error('A public file did not load');
    const bytes = await answer.arrayBuffer();
    files.set(new URL(url).href, bytes);
    return bytes;
  };
  type Entry = { urls: string[] };
  const list = JSON.parse(new TextDecoder().decode(await get(KEY_LIST))) as {
    response: { fheKeyInfo: { fhePublicKey: Entry }[]; crs: Record<string, Entry> };
  };
  const { fheKeyInfo, crs } = list.response;
  const entries = [...fheKeyInfo.map((k) => k.fhePublicKey), ...Object.values(crs)];
  await Promise.all(entries.flatMap((e) => e.urls).map(get));
}

/** Loads the page's own later code now. Otherwise our server would get direct calls while Nym is on. */
async function loadCode() {
  const answer = await native('/private-code.json');
  if (!answer.ok) throw new Error('The list of code files did not load');
  const load = (href: string) =>
    new Promise((yes, no) => {
      const link = Object.assign(document.createElement('link'), { rel: 'modulepreload', href, onload: yes });
      link.onerror = no;
      document.head.append(link);
    });
  await Promise.all(((await answer.json()) as string[]).map(load));
}

const STORE = 'wasm-client-storage-'; // how Nym names what it saves in this browser
/**
 * A new Nym identity for every page. Nym refuses the same one twice, so a second tab could not connect, and one that
 * stays the same would tie a visitor's visits together. Identities of closed pages are deleted.
 */
async function freshIdentity(): Promise<string> {
  const id = `cutin-${crypto.randomUUID()}`;
  if ('locks' in navigator) {
    // Held until the page closes, so other tabs know that this identity is in use.
    await new Promise<void>((held) => {
      void navigator.locks.request(STORE + id, () => {
        held();
        return new Promise(() => undefined);
      });
    });
    const saved = await indexedDB.databases().catch(() => []); // some browsers can't list them
    // Asked second: whatever was saved by then already had its lock, so an open page never loses its identity.
    const used = new Set((await navigator.locks.query()).held?.map((l) => l.name));
    for (const { name } of saved) if (name?.startsWith(STORE) && !used.has(name)) indexedDB.deleteDatabase(name);
  }
  return id;
}

/** What private mode was doing when it stopped. The page can only see that much, not who is to blame. */
export type Stage = 'files' | 'connect' | 'answer';
let stage: Stage = 'files';
export const stoppedAt = () => stage;

let starting: Promise<void> | undefined;
/** Works once per page. After a failure the page has to be loaded again. */
export const startPrivate = (say: (text: string) => void): Promise<void> => (starting ??= start(say));
async function start(say: (text: string) => void) {
  // Said even when private mode works, so that a silent console never means "we forgot to check".
  console.info(`CutIn private mode: on. All calls go through Nym or fail. Contract ${CUTIN}, server ${SERVER}.`);
  try {
    say('Getting public files.');
    const [nym] = await Promise.all([import('@nymproject/mix-fetch'), within(60_000, loadFiles()), loadCode()]);
    stage = 'connect';
    say('Connecting to Nym.');
    await within(90_000, nym.setupMixTunnel({ clientId: await freshIdentity() })); // Nym's own settings: its fake traffic and random delays stay on
    mixFetch = nym.mixFetch;
    lock();
    stage = 'answer';
    say('Checking that answers come back.');
    await within(25_000, firstAnswer(nym.mixFetch));
    sessionStorage.removeItem(TRIES);
    greeted = greet(nym.mixFetch); // after the first answer: more at once would make "on" come later
    open();
  } catch (error) {
    // Some Nym exits accept a connection and then never answer. Only a new page can choose another one.
    const tries = Number(sessionStorage.getItem(TRIES) ?? 0) + 1;
    if (tries < 3) {
      sessionStorage.setItem(TRIES, String(tries));
      say('That did not work. Starting again.');
      location.reload();
      return new Promise<void>(() => undefined);
    }
    sessionStorage.removeItem(TRIES);
    fail(error);
    throw error;
  }
}
const TRIES = 'cutin:private-tries';
/** The first call to each service is the slow one, so all are made now. One answer proves that Nym works. */
function firstAnswer(go: typeof fetch) {
  const post = { method: 'POST', headers: { 'content-type': 'application/json' } };
  const body = '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}';
  const first = async (url: string) => {
    const start = performance.now();
    await go(url, { ...post, body });
    count(new URL(url).host, 'nym', Math.round(performance.now() - start));
  };
  return Promise.any([...RPCS, SEPOLIA].map(first));
}

/** The first call to a service through Nym takes 10 to 20 seconds longer. This makes it before it is needed. */
const greet = (go: typeof fetch) =>
  Promise.allSettled(
    [`${SERVER}/private-code.json`, KEY_LIST].map(async (url) => {
      const start = performance.now();
      await go(url);
      count(new URL(url).host, 'nym', Math.round(performance.now() - start));
    }),
  );
let greeted: Promise<unknown> | undefined;

/** The address an outside service sees when this page calls it. */
export async function seenAddress(): Promise<string | undefined> {
  await tunnel;
  await greeted; // the services that the visitor is waiting for come first
  const text = (await (await routed(ECHO)).text()).trim();
  return /^[\d.]{7,15}$|^[\da-f:]{3,39}$/i.test(text) ? text : undefined;
}
/** Makes a direct call on purpose, around our own code. */
export const tryBypass = (): Promise<Bypass> =>
  tryDirect(
    () => native(RPCS[0], { method: 'POST', mode: 'no-cors', body: '{}' }),
    (refused) => {
      const see = (e: SecurityPolicyViolationEvent) => {
        if (e.effectiveDirective === 'connect-src') refused(e.blockedURI);
      };
      document.addEventListener('securitypolicyviolation', see);
      return () => {
        document.removeEventListener('securitypolicyviolation', see);
      };
    },
    RPCS[0],
    () => new Promise((r) => setTimeout(r, 500)),
  );
