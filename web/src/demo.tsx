import { type ReactNode, useEffect, useRef, useState } from 'react';

import { Bar, MoneyStrip, Page, type Piece, SealedName } from './parts.js';
import { amounts, demoRun, dollars, recordedOn, step, txLink } from './record.js';

const { Ana: ANA_KNOWS, Ben: BEN_KNOWS } = demoRun.sealedNames;

type Tx = { label: string; name: string };
type Step = { title: string; story: string; button: string; done: string; txs: Tx[] };
const STEPS: Step[] = [
  {
    title: 'Two introducers seal a name',
    story: `Ana thinks ${ANA_KNOWS} will hire this firm. Ben thinks it will be ${BEN_KNOWS}. Each seals a name before telling the firm anything.`,
    button: 'Seal both names',
    done: 'Both names are sealed.',
    txs: [
      { label: "Ana's seal", name: 'Ana seals Harbor Studio' },
      { label: "Ben's seal", name: 'Ben seals Pine & Co' },
    ],
  },
  {
    title: 'The client signs up',
    story: `${ANA_KNOWS} proves who it is and joins.`,
    button: 'Compare the names',
    done: 'Compared 2 names. The result is sealed.',
    txs: [
      { label: 'Joining', name: 'Harbor Studio joins' },
      { label: 'Comparing', name: 'compare the names' },
    ],
  },
  {
    title: 'The client pays',
    story: `${ANA_KNOWS} pays the firm ${dollars(amounts.payment)} through CutIn.`,
    button: `Pay ${dollars(amounts.payment)}`,
    done: 'Paid. The split is sealed.',
    txs: [{ label: 'The payment', name: 'Harbor Studio pays $10,000' }],
  },
  {
    title: 'Everyone gets paid',
    story: 'One transaction pays Ana and Ben together. Both amounts stay sealed.',
    button: "Pay everyone's claims",
    done: 'Each of them has a sealed result.',
    txs: [
      { label: 'Ana and Ben', name: 'one claimBatch pays Ana and Ben' },
      { label: 'Cashback', name: 'claim cashback' },
      { label: 'The firm', name: 'firm withdraws' },
    ],
  },
];

type Reader = 'ana' | 'ben' | 'client' | 'firm';
const RESULTS: { id: Reader; who: string; text: string }[] = [
  { id: 'ana', who: 'Ana', text: `Your cut: ${dollars(amounts.ana, true)}` },
  { id: 'ben', who: 'Ben', text: 'Nothing from this client.' },
  { id: 'client', who: 'Client', text: `Your cashback: ${dollars(amounts.client, true)}` },
  { id: 'firm', who: 'Firm', text: `Your share: ${dollars(amounts.firm, true)}` },
];

const Transactions = ({ txs }: { txs: Tx[] }) => (
  <p className="muted">
    {txs.length > 1 ? 'Real testnet transactions: ' : 'Real testnet transaction: '}
    {txs.map(({ label, name }, i) => (
      <span key={name}>
        {i > 0 && ', '}
        <a href={txLink(step(name).hash)} target="_blank" rel="noreferrer">
          {label}
        </a>
      </span>
    ))}
  </p>
);

export function Demo() {
  const [done, setDone] = useState(0);
  const [opened, setOpened] = useState<Reader[]>([]);
  const [person, setPerson] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const finished = done === STEPS.length;
  const next = STEPS.at(done);
  const last = done > 0 ? STEPS[done - 1] : undefined;
  const isOpen = (r: Reader) => opened.includes(r);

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
  const result = (r: Reader) =>
    finished && (
      <p className="outcome">{isOpen(r) ? RESULTS.find((x) => x.id === r)?.text : 'A sealed result is waiting.'}</p>
    );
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
    <Page here="demo">
      <p className="recorded">Recorded on {recordedOn}. Real testnet transactions, pretend people.</p>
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
                <span>The payment, to scale</span>
                <strong>{dollars(amounts.payment)}</strong>
              </figcaption>
              <MoneyStrip open={opened.filter((r): r is Piece => r !== 'ben')} />
              <p className="muted">
                {opened.length === 0 && `Only ${ANA_KNOWS} can read this amount. The split is sealed.`}
                {opened.length > 0 && opened.length < RESULTS.length && 'Dark parts are still sealed.'}
                {opened.length === RESULTS.length &&
                  `Firm ${dollars(amounts.firm)}, Ana ${dollars(amounts.ana)}, client ${dollars(amounts.client)}.`}
              </p>
            </figure>
          )}

          {next ? (
            <button
              className="button"
              type="button"
              onClick={() => {
                setDone(done + 1);
              }}
            >
              {next.button}
            </button>
          ) : (
            <ul className="results">
              {RESULTS.map((r) => (
                <li key={r.id} className={isOpen(r.id) ? `is-open ${r.id}` : ''}>
                  <span className="who">{r.who}</span>
                  <button
                    className={isOpen(r.id) ? 'opened' : 'button second'}
                    type="button"
                    aria-disabled={isOpen(r.id)}
                    onClick={() => {
                      if (!isOpen(r.id)) setOpened([...opened, r.id]);
                    }}
                  >
                    {isOpen(r.id) ? r.text : `Open as ${r.who}`}
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div role="status" className={finished ? 'status at-end' : 'status'}>
            {last && !finished && <p>{last.done}</p>}
            {opened.length === RESULTS.length && (
              <p className="ending">Ana got paid. Ben didn't. Only they can read their own result.</p>
            )}
          </div>
          {last && <Transactions txs={last.txs} />}
          {finished && (
            <p>
              <a href="/proof">Check it yourself</a>
              <button
                className="link"
                type="button"
                onClick={() => {
                  setDone(0);
                  setOpened([]);
                }}
              >
                Start again
              </button>
            </p>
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
    </Page>
  );
}
