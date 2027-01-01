// Runs the live demo like impatient visitors, who press every button at once, and measures what they wait for.
//   RUNS=10 AT_ONCE=1 npx hardhat run scripts/live-runs.ts --network bscTestnet     uses this computer as the server
//   BASE=https://...  in front measures the website's own server instead
// Adds every run, failed ones included, to docs/live-runs.json.
import { DEMO } from '../shared/contracts.js';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import hre, { network } from 'hardhat';
import { configVariable } from 'hardhat/config';
import type { Hex } from 'viem';

import { DEMO_SEED } from '../hardhat.config.js';
import { answer } from '../server/demo-live.js';
import { NEEDS } from '../shared/demo.js';
import type { DemoTx, Part, Reader, StepAnswer, StepName } from '../shared/demo.js';

const FILE = 'docs/live-runs.json';
const RUNS = Number(process.env.RUNS ?? 1);
const AT_ONCE = Number(process.env.AT_ONCE ?? 1);
const BASE = process.env.BASE;
const EXPECTED: Record<Reader, number> = { ana: 400, ben: 0, client: 100, firm: 9_500 };

const { viem, networkName } = await network.create();
const pub = await viem.getPublicClient();
if (networkName !== 'bscTestnet' || (await pub.getChainId()) !== 97) throw new Error('Only for BSC testnet (97)');
if (!BASE) {
  const secret = (name: string) =>
    hre.hooks.runHandlerChain('configurationVariables', 'fetchValue', [configVariable(name)], () =>
      Promise.reject(new Error(`${name} is not in the keystore`)),
    );
  process.env.DEMO_SEED = await secret(DEMO_SEED);
  process.env.DEMO_SIGNER_KEY = await secret('CUTIN_DEMO_IDENTITY_SIGNER_KEY');
  process.env.DEMO_FIRM_KEY = await secret('CUTIN_DEMO_FIRM_KEY');
  process.env.DEMO_ADDRESS = DEMO;
  process.env.DEMO_RUNS_PER_DAY = '200';
}

type Name = 'start' | 'prepare' | 'step' | 'open';
type Answer = Partial<StepAnswer> & { error?: string; prepared?: string; dollars?: number };
async function ask(name: Name, body: object, visitor: number): Promise<Answer> {
  const request = new Request(`${BASE ?? 'http://localhost'}/api/demo/${name}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(BASE ? {} : { 'x-forwarded-for': `visitor-${String(visitor)}` }),
    },
    body: JSON.stringify(body),
  });
  const res = await (BASE ? fetch(request) : answer(name)(request));
  const a = (await res.json()) as Answer;
  if (a.error) throw new Error(`${name} ${JSON.stringify(Object.values(body).at(-1)).slice(0, 12)}: ${a.error}`);
  return a;
}

type Result = {
  at: string;
  server: string;
  together: number;
  ok: boolean;
  problem?: string;
  seconds: Record<string, number>;
  total: number;
  gas: number;
  compared?: number;
  results: Partial<Record<Reader, number>>;
  transactions: DemoTx[];
};
async function visit(visitor: number): Promise<Result> {
  const began = Date.now();
  const r: Result = {
    at: new Date(began).toISOString(),
    server: BASE ? new URL(BASE).host : 'local',
    together: AT_ONCE,
    ok: false,
    seconds: {},
    total: 0,
    gas: 0,
    results: {},
    transactions: [],
  };
  const timed = async <T>(what: string, work: () => Promise<T>) => {
    const start = Date.now();
    try {
      return await work();
    } finally {
      r.seconds[what] = (Date.now() - start) / 1000;
    }
  };
  try {
    let run = (await timed('start', () => ask('start', { company: 'harbor-studio' }, visitor))).run;
    // As in the browser: all encryption starts at once, in the background.
    const first = run;
    const prepare = (part: Part) => {
      const answer = ask('prepare', { run: first, part }, visitor);
      answer.catch(() => undefined); // reported by the step that needs it
      return answer;
    };
    const ready = { ana: prepare('ana'), ben: prepare('ben'), join: prepare('join'), pay: prepare('pay') };
    for (const step of ['seal', 'join', 'pay', 'claim'] as StepName[]) {
      const a = await timed(step, async () => {
        const prepared = (await Promise.all(NEEDS[step].map((part) => ready[part]))).map((a) => a.prepared);
        return ask('step', { prepared, run, step }, visitor);
      });
      run = a.run;
      r.compared = a.compared;
      r.transactions.push(...(a.txs ?? []));
    }
    await timed('open', () =>
      Promise.all(
        (['ana', 'ben', 'client', 'firm'] as Reader[]).map(async (reader) => {
          r.results[reader] = (await timed(`open ${reader}`, () => ask('open', { run, reader }, visitor))).dollars;
        }),
      ),
    );
    r.ok = (Object.keys(EXPECTED) as Reader[]).every((k) => r.results[k] === EXPECTED[k]);
    if (!r.ok) r.problem = 'WRONG RESULT';
  } catch (e) {
    r.problem = e instanceof Error ? e.message : 'unknown';
  }
  r.total = (Date.now() - began) / 1000;
  for (const { hash } of r.transactions)
    r.gas += Number((await pub.getTransactionReceipt({ hash: hash as Hex })).gasUsed);
  return r;
}

const all = existsSync(FILE) ? (JSON.parse(readFileSync(FILE, 'utf8')) as Result[]) : [];
for (let i = 0; i < RUNS; i += AT_ONCE) {
  const some = await Promise.all(Array.from({ length: Math.min(AT_ONCE, RUNS - i) }, (_, k) => visit(i + k)));
  for (const r of some) {
    all.push(r);
    const parts = Object.entries(r.seconds).map(([k, s]) => `${k} ${s.toFixed(1)}`);
    console.log(
      `${r.ok ? 'ok  ' : 'FAIL'} ${r.total.toFixed(1)} s  gas ${String(r.gas)}  ${parts.join(', ')} ${r.problem ?? ''}`,
    );
  }
  writeFileSync(FILE, `${JSON.stringify(all, null, 2)}\n`);
}
process.exit(0);
