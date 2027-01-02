import { type ReactNode, useEffect, useRef, useState } from 'react';

import { COMPANIES, type DemoError, type DemoTx, PAYMENT, type Reader, type StepName } from '../../shared/demo.js';
import { save } from './app/store.js';
import { useLive } from './live.js';
import { Bar, Page, type Piece, SealedName } from './parts.js';
import { GoldSlice } from './slice.js';
import { amounts, demoRun, dollars, recordedOn, step, txLink } from './record.js';

/** Seconds: the medians of single runs on the website itself, rounded up. See docs/live-demo.md. */
const USUAL: Record<StepName | 'open', number> = { seal: 19, join: 3, pay: 2, claim: 2, open: 24 };
const TOO_LONG = 60;

type Step = { id: StepName; title: string; story: string; button: string; waiting: string; done: string };
const stepsFor = (company: string, other: string, compared: number): Step[] => [
  {
    id: 'seal',
    title: 'Two introducers seal a name',
    story:
      company === other
        ? `Ana introduced ${company}. Ben only guesses that name, and he seals it first. Can he take Ana's fee?`
        : `Ana thinks ${company} will hire this firm. Ben thinks it will be ${other}. Each seals a name before telling the firm anything.`,
    button: 'Seal both names',
    waiting: company === other ? 'Sealing both names, Ben first.' : 'Sealing both names.',
    done: 'Both names are sealed.',
  },
  {
    id: 'join',
    title: 'The client signs up',
    story:
      company === other
        ? `${company} proves who it is and names Ana. Her wallet is sealed too, so nobody sees whom it named.`
        : `${company} proves who it is and joins.`,
    button: 'Compare the names',
    waiting: 'Joining and comparing the sealed names.',
    done: `Compared ${String(compared)} names. The result is sealed.`,
  },
  {
    id: 'pay',
    title: 'The client pays',
    story: `${company} pays the firm ${dollars(PAYMENT)} through CutIn.`,
    button: `Pay ${dollars(PAYMENT)}`,
    waiting: 'Paying.',
    done: 'Paid. The split is sealed.',
  },
  {
    id: 'claim',
    title: 'Everyone gets paid',
    story: 'One transaction pays Ana and Ben together. Both amounts stay sealed.',
    button: "Pay everyone's claims",
    waiting: "Paying everyone's claims.",
    done: 'Each of them has a sealed result.',
  },
];

const tx = (label: string, name: string): DemoTx => ({ label, hash: step(name).hash });
const RECORDED: { txs: Record<StepName, DemoTx[]>; dollars: Record<Reader, number> } = {
  txs: {
    seal: [
      tx("Ana's seal", `Ana seals ${demoRun.sealedNames.Ana}`),
      tx("Ben's seal", `Ben seals ${demoRun.sealedNames.Ben}`),
    ],
    join: [tx('Joining', 'Harbor Studio joins'), tx('Comparing', 'compare the names')],
    pay: [tx('The payment', 'Harbor Studio pays $10,000')],
    claim: [
      tx('Ana and Ben', 'one claimBatch pays Ana and Ben'),
      tx('Cashback', 'claim cashback'),
      tx('The firm', 'firm withdraws'),
    ],
  },
  dollars: { ana: amounts.ana, ben: amounts.ben, client: amounts.client, firm: amounts.firm },
};

const READERS: { id: Reader; who: string; label: string }[] = [
  { id: 'ana', who: 'Ana', label: 'Your cut' },
  { id: 'ben', who: 'Ben', label: 'Your cut' },
  { id: 'client', who: 'Client', label: 'Your cashback' },
  { id: 'firm', who: 'Firm', label: 'Your share' },
];
const resultText = (label: string, amount: number) =>
  amount ? `${label}: ${dollars(amount, true)}` : 'Nothing from this client.';

const Transactions = ({ txs }: { txs: DemoTx[] }) => (
  <p className="muted">
    {txs.length > 1 ? 'Real testnet transactions: ' : 'Real testnet transaction: '}
    {txs.map(({ label, hash }, i) => (
      <span key={hash}>
        {i > 0 && ', '}
        <a href={txLink(hash)} target="_blank" rel="noreferrer">
          {label}
        </a>
      </span>
    ))}
  </p>
);

/** Real waiting time, counted here. No progress bar, because nobody knows how far the network is. */
function Waiting({ text, usual, since }: { text: string; usual: number; since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1_000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  const seconds = Math.max(0, Math.round((now - since) / 1_000));
  return (
    <>
      <p>
        {text} This usually takes about {usual} seconds. <span aria-hidden="true">{seconds} so far.</span>
      </p>
      {seconds >= TOO_LONG && (
        <p>The test network is slower than usual. You can keep waiting, or watch the recording instead.</p>
      )}
    </>
  );
}

const PROBLEMS: Record<DemoError, string> = {
  NETWORK: "The test network isn't answering. Watch the recording instead.",
  FAILED: 'The test network refused a transaction. Start again, or watch the recording instead.',
  SLOW: 'The test network is taking too long. Try again: nothing can be paid twice. Or watch the recording instead.',
  BUSY: 'The live demo has no free wallets right now. Watch the recording instead, or come back later.',
  TOO_MANY_REQUESTS: 'You have used the live demo a lot today. Watch the recording instead, or come back later.',
  TAKEN: 'Another visitor was faster and got these pretend people. Start again to get new ones.',
  EXPIRED: 'This run is more than 30 minutes old. Start again to get a new one.',
  BAD_REQUEST: 'This run got mixed up. Start again to get a new one.',
};
const TRY_AGAIN: DemoError[] = ['NETWORK', 'SLOW'];

type Mode = 'live' | 'recorded';
const modeNow = (): Mode => (location.hash === '#recorded' ? 'recorded' : 'live');

export function Demo() {
  const [mode, setMode] = useState(modeNow);
  useEffect(() => {
    const change = () => {
      setMode(modeNow());
    };
    addEventListener('hashchange', change);
    return () => {
      removeEventListener('hashchange', change);
    };
  }, []);
  return (
    <Page here="demo">
      <div className="mode">
        <p>
          {mode === 'live'
            ? 'Live on BNB Smart Chain testnet. Pretend people, test money.'
            : `Recorded on ${recordedOn}. Real testnet transactions, pretend people.`}
        </p>
        <nav className="switch" aria-label="Demo version">
          <a href="#live" aria-current={mode === 'live' ? 'true' : undefined}>
            Live
          </a>
          <a href="#recorded" aria-current={mode === 'recorded' ? 'true' : undefined}>
            Recorded
          </a>
        </nav>
      </div>
      <Run key={mode} isLive={mode === 'live'} />
    </Page>
  );
}

function Run({ isLive }: { isLive: boolean }) {
  const [done, setDone] = useState(0);
  const [opened, setOpened] = useState<Reader[]>([]);
  const [person, setPerson] = useState(0);
  const [slug, setSlug] = useState<string>(COMPANIES[0].slug);
  const { live, take, open, restart } = useLive(slug, isLive);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);

  const chosen = COMPANIES.findIndex((c) => c.slug === slug);
  const names = isLive
    ? { company: COMPANIES[chosen].name, other: COMPANIES[chosen].name }
    : { company: demoRun.sealedNames.Ana, other: demoRun.sealedNames.Ben };
  const { company: ANA_KNOWS, other: BEN_KNOWS } = names;
  const STEPS = stepsFor(ANA_KNOWS, BEN_KNOWS, isLive ? (live.compared ?? 2) : 2);
  const money = isLive ? live.dollars : RECORDED.dollars;

  const finished = done === STEPS.length;
  const next = STEPS.at(done);
  const last = done > 0 ? STEPS[done - 1] : undefined;
  const lastTxs = last && (isLive ? live.txs[last.id] : RECORDED.txs[last.id]);
  const isOpen = (r: Reader) => opened.includes(r);
  const { waiting, problem } = live;
  const waitingStep = STEPS.find((s) => s.id === waiting?.for);
  const waitingReader = READERS.find((r) => r.id === waiting?.for);
  const mustRestart = problem !== undefined && !TRY_AGAIN.includes(problem.code);

  const press = async (id: StepName) => {
    if (waiting) return;
    if (!isLive || (await take(id))) setDone(done + 1);
  };
  const pressOpen = async (r: Reader) => {
    if (isOpen(r) || waiting) return;
    if (!isLive || (await open(r))) setOpened((o) => [...o, r]);
  };
  const startAgain = () => {
    setDone(0);
    setOpened([]);
    if (isLive) restart();
  };

  // The main button goes away at the end, so the keyboard position moves to the new heading instead of getting lost.
  useEffect(() => {
    if (moved.current && (finished || done === 0)) heading.current?.focus();
    moved.current = true;
  }, [finished, done]);

  const sealed = done >= 1;
  const own = (who: string, name: string): ReactNode => (
    <>
      <p>
        <SealedName name={name} sealed={sealed} />
      </p>
      <p className="muted">{sealed ? `${who} can still read it: ${name}.` : 'Not sealed yet.'}</p>
    </>
  );
  const textOf = (r: Reader) => resultText(READERS.find((x) => x.id === r)?.label ?? '', money[r] ?? 0);
  const result = (r: Reader) =>
    finished && <p className="outcome">{isOpen(r) ? textOf(r) : 'A sealed result is waiting.'}</p>;
  const twoBars = (
    <p>
      <Bar /> <Bar />
      <span className="muted caption">2 sealed names</span>
    </p>
  );
  const people: { name: string; role: string; view: ReactNode }[] = [
    {
      name: 'Ana',
      role: 'introducer',
      view: (
        <>
          {own('Ana', ANA_KNOWS)}
          {result('ana')}
        </>
      ),
    },
    {
      name: 'Ben',
      role: 'introducer',
      view: (
        <>
          {own('Ben', BEN_KNOWS)}
          {result('ben')}
        </>
      ),
    },
    {
      name: 'The firm',
      role: 'gets the client',
      view: (
        <>
          {sealed ? twoBars : <p>Nothing yet.</p>}
          {done === 2 && <p>A new client. Not who introduced them.</p>}
          {done === 3 && <p>A payment came in. Its share is sealed until it withdraws.</p>}
          {result('firm')}
        </>
      ),
    },
    {
      name: 'The public',
      role: 'anyone looking at the blockchain',
      view: (
        <>
          {sealed ? twoBars : <p>Nothing yet.</p>}
          {done === 2 && <p>A wallet joined. No company name.</p>}
          {done === 3 && <p>A wallet paid. No amount.</p>}
          {finished && <p>Ana and Ben were each sent a sealed amount.</p>}
        </>
      ),
    },
  ];

  return (
    <div className="demo">
      <section className="story" aria-labelledby="story-title">
        <p className="muted">{finished ? 'All paid' : `Step ${String(done + 1)} of ${String(STEPS.length)}`}</p>
        <h1 id="story-title" ref={heading} tabIndex={-1}>
          {next ? next.title : 'Open each result'}
        </h1>
        <p className="lead">{next ? next.story : 'Each person can open their own result, and nobody else can.'}</p>

        {done >= 3 && (
          <figure className="payment in-story">
            <figcaption>
              <span>The payment</span>
              <strong>{dollars(PAYMENT)}</strong>
            </figcaption>
            <GoldSlice open={opened.filter((r): r is Piece => r !== 'ben')} money={money} />
            <p className="muted">
              {opened.length === 0 && `Only ${ANA_KNOWS} can read this amount. The split is sealed.`}
              {opened.length > 0 && opened.length < READERS.length && 'Dark parts are still sealed.'}
              {opened.length === READERS.length &&
                `Firm ${dollars(money.firm ?? 0)}, Ana ${dollars(money.ana ?? 0)}, client ${dollars(money.client ?? 0)}.`}
            </p>
          </figure>
        )}

        {next ? (
          <>
            {isLive && done === 0 && (
              <fieldset className="choose" disabled={waiting !== undefined}>
                <legend>
                  The client in this run <span className="muted">Pretend companies</span>
                </legend>
                <div className="options">
                  {COMPANIES.map((c) => (
                    <label key={c.slug}>
                      <input
                        type="radio"
                        name="company"
                        checked={slug === c.slug}
                        onChange={() => {
                          setSlug(c.slug);
                        }}
                      />
                      {c.name}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <button
              className="button"
              type="button"
              aria-disabled={waiting !== undefined || mustRestart}
              onClick={() => {
                if (!mustRestart) void press(next.id);
              }}
            >
              {next.button}
            </button>
          </>
        ) : (
          <ul className="results">
            {READERS.map((r) => (
              <li key={r.id} className={isOpen(r.id) ? `is-open ${r.id}` : ''}>
                <span className="who">{r.who}</span>
                <button
                  className={isOpen(r.id) ? 'opened' : 'button second'}
                  type="button"
                  aria-disabled={isOpen(r.id) || waiting !== undefined}
                  onClick={() => {
                    void pressOpen(r.id);
                  }}
                >
                  {isOpen(r.id) ? textOf(r.id) : `Open as ${r.who}`}
                </button>
              </li>
            ))}
          </ul>
        )}

        <div role="status" className={finished ? 'status at-end' : 'status'}>
          {waiting && waitingStep && (
            <Waiting text={waitingStep.waiting} usual={USUAL[waitingStep.id]} since={waiting.since} />
          )}
          {waiting && waitingReader && (
            <Waiting text={`Opening as ${waitingReader.who}.`} usual={USUAL.open} since={waiting.since} />
          )}
          {problem && (
            <div className="problem">
              <p>{PROBLEMS[problem.code]}</p>
              <p className="actions">
                <a className="go" href="#recorded">
                  Watch the recording
                </a>
                {(mustRestart || !problem.at) && (
                  <button className="link" type="button" onClick={startAgain}>
                    Start again
                  </button>
                )}
              </p>
            </div>
          )}
          {last && !finished && !waiting && !problem && <p>{last.done}</p>}
          {opened.length === READERS.length && (
            <p className="ending">
              {ANA_KNOWS === BEN_KNOWS
                ? 'Ben guessed right and was first. Ana still got paid, because the client named her. The public record looks the same for both.'
                : "Ana got paid. Ben didn't. The public record looks the same for both."}
            </p>
          )}
        </div>
        {lastTxs && <Transactions txs={lastTxs} />}
        {finished && (
          <p className="actions">
            <a className="go" href="/proof">
              Check it yourself
            </a>
            <button className="link" type="button" onClick={startAgain}>
              Start again
            </button>
          </p>
        )}
        {finished && (
          <div className="next-up">
            <h2>Next: hide where you are, too</h2>
            <p>
              This demo uses our own test wallets. When you seal a name yourself, private mode also hides your internet
              address with Nym. You can connect MetaMask or Rabby, or make a test wallet.
            </p>
            {/* Turns it on first, so the page opens in private mode. It can be turned off there. */}
            <a className="button second" href="/introduce" onClick={() => void save('private', true)}>
              Try private mode
            </a>
          </div>
        )}
      </section>

      <section className="people" aria-label="What each person sees">
        <div className="tabs">
          {people.map((p, i) => (
            <button
              key={p.name}
              type="button"
              aria-pressed={i === person}
              onClick={() => {
                setPerson(i);
              }}
            >
              {p.name}
            </button>
          ))}
        </div>
        {people.map((p, i) => (
          <article key={p.name} className={i === person ? 'person is-shown' : 'person'}>
            <h2>
              {p.name}
              <span className="muted">{p.role}</span>
            </h2>
            <div>{p.view}</div>
          </article>
        ))}
      </section>
    </div>
  );
}
