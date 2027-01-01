// Asks our server to finish what comes after a sign-up or a payment: comparing the names and paying everyone in order.
import { useEffect, useRef, useState } from 'react';
import type { Hex } from 'viem';

import { sawOwn } from './chain.js';

async function ask(body: object): Promise<boolean | undefined> {
  try {
    // `keepalive`: it also goes out when the visitor closes the page right now.
    const res = await fetch('/api/payouts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      keepalive: true,
    });
    const { done, block } = (await res.json()) as { done?: boolean; block?: string };
    if (block) sawOwn(BigInt(block));
    return done;
  } catch {
    return undefined;
  }
}
/** Called as soon as a transaction is sent. Our server waits for it, then finishes the rest, with or without this page. */
export const finishAfter = (hash: Hex, client?: bigint) =>
  void ask({ after: hash, ...(client === undefined ? {} : { client: String(client) }) });
/** Picks up whatever anybody left unfinished, always for everyone in order. */
export const finishOthers = () => ask({});

const PATIENCE = 20_000;
/**
 * While something is due for this client, our server works on it. True when the visitor should get a button to do it
 * from their own wallet, because our server does not answer or takes long.
 */
export function useFinish(client: bigint, isDue: boolean, refresh: () => void) {
  const [needsHelp, setNeedsHelp] = useState(false);
  const again = useRef(refresh);
  again.current = refresh;
  useEffect(() => {
    setNeedsHelp(false);
    if (!isDue) return;
    const stop = new AbortController();
    const timer = setTimeout(() => {
      setNeedsHelp(true);
    }, PATIENCE);
    void (async () => {
      for (let tries = 0, failed = 0; tries < 5; tries++) {
        if (failed) await new Promise((r) => setTimeout(r, 1_500)); // one bad answer is no reason to bother the visitor
        const done = await ask({ client: String(client) });
        if (stop.signal.aborted) return;
        if (done === undefined) {
          if (++failed > 2) break;
          continue;
        }
        again.current();
        if (done) return;
      }
      setNeedsHelp(true);
    })();
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  }, [client, isDue]);
  return needsHelp;
}
