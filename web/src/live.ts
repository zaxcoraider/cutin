// One live run of the demo, driven by the server. Nothing here is simulated: a step ends when the network confirms it.
import { useCallback, useEffect, useRef, useState } from 'react';

import type {
  DemoError,
  DemoTx,
  OpenAnswer,
  Part,
  PrepareAnswer,
  Reader,
  StartAnswer,
  StepAnswer,
  StepName,
} from '../../shared/demo.js';
import { NEEDS } from '../../shared/demo.js';

export class LiveError extends Error {
  readonly code: DemoError;
  constructor(code: DemoError) {
    super(code);
    this.code = code;
  }
}

async function ask<T>(name: string, body: object, signal: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/demo/${name}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  } catch {
    throw new LiveError('NETWORK');
  }
  const answer = (await res.json().catch(() => null)) as (T & { error?: DemoError }) | null;
  if (!answer) throw new LiveError(res.status === 504 ? 'SLOW' : 'NETWORK');
  if (answer.error) throw new LiveError(answer.error);
  return answer;
}

/** The server gives up after a minute, but a busy network can need longer. Opening only reads, so asking again is safe. */
async function openPatiently(body: object, signal: AbortSignal) {
  const start = Date.now();
  for (;;) {
    try {
      return await ask<OpenAnswer>('open', body, signal);
    } catch (e) {
      const isSlow = e instanceof LiveError && e.code === 'SLOW';
      if (!isSlow || signal.aborted || Date.now() - start > 180_000) throw e;
    }
  }
}

/** Keeps a result that is still on its way. A failed one is asked for again next time. */
function keep<T>(make: () => Promise<T>) {
  let kept: Promise<T> | undefined;
  return () => {
    if (!kept) {
      kept = make();
      kept.catch(() => (kept = undefined));
    }
    return kept;
  };
}

type Session = {
  signal: AbortSignal;
  start: () => Promise<StartAnswer>;
  prepare: Record<Part, () => Promise<PrepareAnswer>>;
  open: Record<Reader, () => Promise<OpenAnswer>>;
  note?: string;
};
const READERS: Reader[] = ['ana', 'ben', 'client', 'firm'];

function newSession(company: string, signal: AbortSignal): Session {
  const start = keep(() => ask<StartAnswer>('start', { company }, signal));
  const prepare = (part: Part) =>
    keep(async () => ask<PrepareAnswer>('prepare', { run: (await start()).run, part }, signal));
  const session: Session = {
    signal,
    start,
    prepare: { ana: prepare('ana'), ben: prepare('ben'), join: prepare('join'), pay: prepare('pay') },
    open: Object.fromEntries(
      READERS.map((reader) => [reader, keep(() => openPatiently({ run: session.note, reader }, signal))]),
    ) as Session['open'],
  };
  return session;
}

export type Live = {
  names?: { company: string; other: string };
  txs: Partial<Record<StepName, DemoTx[]>>;
  compared?: number;
  dollars: Partial<Record<Reader, number>>;
  /** What is being waited for, and since when. */
  waiting?: { for: StepName | Reader; since: number };
  problem?: { code: DemoError; at?: StepName | Reader };
};

export function useLive(company: string, on: boolean) {
  const [live, setLive] = useState<Live>({ txs: {}, dollars: {} });
  const [round, setRound] = useState(0);
  const session = useRef<Session>(undefined);

  useEffect(() => {
    if (!on) return;
    const stop = new AbortController();
    const s = newSession(company, stop.signal);
    session.current = s;
    setLive({ txs: {}, dollars: {} });
    // The encryption takes several seconds, so it is done while the visitor reads.
    void (async () => {
      try {
        const { company: name, other } = await s.start();
        if (stop.signal.aborted) return;
        setLive((l) => ({ ...l, names: { company: name, other } }));
        await Promise.all(Object.values(s.prepare).map((prepare) => prepare()));
      } catch (e) {
        // Problems while preparing show only if nothing can start. A later step asks again and reports its own.
        if (!stop.signal.aborted && e instanceof LiveError)
          setLive((l) => (l.names || l.problem ? l : { ...l, problem: { code: e.code } }));
      }
    })();
    return () => {
      stop.abort();
    };
  }, [company, on, round]);

  const wait = useCallback(async <T>(what: StepName | Reader, work: (s: Session) => Promise<T>) => {
    const s = session.current;
    if (!s) return;
    setLive((l) => ({ ...l, waiting: { for: what, since: Date.now() }, problem: undefined }));
    try {
      const result = await work(s);
      if (s.signal.aborted) return;
      setLive((l) => ({ ...l, waiting: undefined }));
      return result;
    } catch (e) {
      if (s.signal.aborted) return;
      const code = e instanceof LiveError ? e.code : 'NETWORK';
      setLive((l) => ({ ...l, waiting: undefined, problem: { code, at: what } }));
    }
  }, []);

  /** True when the step is confirmed. */
  const take = useCallback(
    async (step: StepName) => {
      const answer = await wait(step, async (s) => {
        const { run } = await s.start();
        const ready = await Promise.all(NEEDS[step].map((part) => s.prepare[part]()));
        const prepared = ready.map((r) => r.prepared);
        // Asking again is safe: the server sends exactly the same transaction, and it can only count once.
        return ask<StepAnswer>('step', { run: s.note ?? run, step, prepared }, s.signal);
      });
      const s = session.current;
      if (!answer || !s) return false;
      s.note = answer.run;
      setLive((l) => ({ ...l, txs: { ...l.txs, [step]: answer.txs }, compared: answer.compared ?? l.compared }));
      if (step === 'claim') for (const r of READERS) s.open[r]().catch(() => undefined); // ready before they are pressed
      return true;
    },
    [wait],
  );

  const open = useCallback(
    async (reader: Reader) => {
      const answer = await wait(reader, (s) => s.open[reader]());
      if (!answer) return false;
      setLive((l) => ({ ...l, dollars: { ...l.dollars, [reader]: answer.dollars } }));
      return true;
    },
    [wait],
  );

  const restart = useCallback(() => {
    setRound((r) => r + 1);
  }, []);
  return { live, take, open, restart };
}
