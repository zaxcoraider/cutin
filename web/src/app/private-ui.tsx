// The private mode switch, the wait for Nym, and the list of connections that anyone can check.
import { useEffect, useState } from 'react';

import type { Bypass } from '../../../shared/bypass.js';
import {
  type Route,
  type Stage,
  isRouteLost,
  routesSoFar,
  seenAddress,
  setPrivate,
  startPrivate,
  stoppedAt,
  tryBypass,
  watchRoutes,
} from './private.js';

export const PrivateOffer = () => (
  <section className="panel private" aria-labelledby="private-title">
    <h2 id="private-title">Private mode is off</h2>
    <p className="measure">
      Services this page calls can see your internet address. Private mode hides it with Nym. It is slower. You can
      still connect your own wallet, like MetaMask or Rabby.
    </p>
    <button
      className="button second"
      type="button"
      onClick={() => {
        setPrivate(true);
      }}
    >
      Turn on private mode
    </button>
    <p className="muted measure">
      Your wallet then only signs a message, which opens a separate private wallet. Your wallet's own connection can't
      go through Nym, so it never sends anything for CutIn.
    </p>
  </section>
);

const TurnOff = () => (
  <button
    className="link flat"
    type="button"
    onClick={() => {
      setPrivate(false);
    }}
  >
    Turn off private mode
  </button>
);

const BLOCKER =
  'If it keeps happening, turn off your ad blocker, Brave Shields or VPN for this site, or use another browser.';
const WHY: Record<Stage, string> = {
  files: `Some files did not load. ${BLOCKER}`,
  connect: `Your browser could not connect to Nym. ${BLOCKER}`,
  answer: 'Nym connected, but no answer came back. Some of its routes are slow. Trying again picks another one.',
};

/** Shown until Nym is ready. Nothing else of the page runs before that. */
export function Connecting({ onReady }: { onReady: () => void }) {
  const [text, setText] = useState('Getting public files.');
  const [failed, setFailed] = useState<Stage>();
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    let old = false;
    startPrivate((t) => {
      if (!old) setText(t);
    }).then(
      () => {
        if (!old) onReady();
      },
      () => {
        if (!old) setFailed(stoppedAt());
      },
    );
    const since = Date.now();
    const timer = setInterval(() => {
      setSeconds(Math.round((Date.now() - since) / 1_000));
    }, 1_000);
    return () => {
      old = true;
      clearInterval(timer);
    };
  }, [onReady]);
  return (
    <section className="panel private" aria-labelledby="private-title">
      <h2 id="private-title">{failed ? 'Private mode could not start' : 'Starting private mode'}</h2>
      <div role="status" className="status">
        {failed ? (
          <div className="problem">
            <p>{WHY[failed]}</p>
            <p>We stopped, so your address wasn't shown with your wallet.</p>
          </div>
        ) : (
          <p>
            {text} This usually takes about 30 seconds. <span aria-hidden="true">{seconds} seconds so far.</span>
          </p>
        )}
      </div>
      {failed && (
        <button
          className="button"
          type="button"
          onClick={() => {
            location.reload();
          }}
        >
          Try again
        </button>
      )}
      <TurnOff />
    </section>
  );
}

/** Some routes stop for 20 seconds and come back, others don't. Stays in view wherever the visitor is on the page, because everything else just seems to wait. */
export function RouteLost() {
  const [isLost, setLost] = useState(isRouteLost);
  useEffect(
    () =>
      watchRoutes(() => {
        setLost(isRouteLost());
      }),
    [],
  );
  return (
    <div role="status" className="route-lost">
      {isLost && (
        <div className="panel">
          <p>
            <strong>Nym is not answering right now.</strong> It may come back by itself. If not, connect again for a new
            route. Your sealed names and money are safe. With MetaMask or Rabby, you sign once more to open your private
            wallet.
          </p>
          <button
            className="button"
            type="button"
            onClick={() => {
              location.reload();
            }}
          >
            Connect again
          </button>
        </div>
      )}
    </div>
  );
}

const middle = (ms: number[]) => [...ms].sort((a, b) => a - b)[Math.floor(ms.length / 2)];

export function PrivateOn() {
  const [address, setAddress] = useState<string>();
  const [routes, setRoutes] = useState<Route[]>(routesSoFar);
  const [bypass, setBypass] = useState<Bypass>();
  useEffect(() => {
    let old = false;
    void seenAddress().then(
      (a) => {
        if (!old) setAddress(a);
      },
      () => undefined,
    );
    const stop = watchRoutes(() => {
      setRoutes(routesSoFar());
    });
    return () => {
      old = true;
      stop();
    };
  }, []);
  return (
    <section className="panel private" aria-labelledby="private-title">
      <h2 id="private-title">Private mode is on</h2>
      <p className="measure">
        {address ? (
          <>
            Services see <strong>{address}</strong>, a shared Nym address, not yours.
          </>
        ) : (
          'Services see a shared Nym address, not yours.'
        )}{' '}
        Your wallet address and the times stay public.
      </p>
      <details>
        <summary>See every connection</summary>
        <div className="scroll">
          <table className="routes" role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader">Service</th>
                <th role="columnheader">Through Nym</th>
                <th role="columnheader">Blocked</th>
                <th role="columnheader">No answer</th>
                <th role="columnheader">Usual time</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {routes.map((r) => (
                <tr role="row" key={r.host}>
                  <td role="cell">{r.host}</td>
                  <td role="cell">{r.nym}</td>
                  <td role="cell">{r.blocked}</td>
                  <td role="cell">{r.failed}</td>
                  <td role="cell">{r.ms.length ? `${(middle(r.ms) / 1000).toFixed(1)} s` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="measure">Don't trust the list? Make a direct call on purpose and see if it gets out.</p>
        <button
          className="button second"
          type="button"
          onClick={() => {
            void tryBypass().then(setBypass);
          }}
        >
          Try to get around Nym
        </button>
        <div role="status" className="status">
          {bypass !== undefined && (
            <p className={bypass === 'got out' ? 'problem' : undefined}>
              {bypass === 'blocked'
                ? 'Your browser blocked the direct call.'
                : bypass === 'got out'
                  ? 'The direct call got out. Turn off private mode and tell us.'
                  : 'This test did not work: the call failed, but not because your browser blocked it. Try again.'}
            </p>
          )}
        </div>
      </details>
      <TurnOff />
    </section>
  );
}
