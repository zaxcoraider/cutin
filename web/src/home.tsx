import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';

import { Page } from './parts.js';
import type { HomeWorld } from './world/home.js';

const CODE = 'https://github.com/zaxcoraider/cutin';
/** Until then the space stays empty. After it, visitors see still images while the 3D keeps loading. */
const TOO_SLOW = 4_000;
const money = (n: number) => `$${n.toLocaleString('en-US')}`;

const PARTS = [
  { id: 'seal', title: 'Sealed name', text: "You lock in the client's name. Nobody else can read it." },
  {
    id: 'match',
    title: 'Blind match',
    text: 'Zama compares names without opening them. Your client has to name you, so a lucky guess wins nothing.',
  },
  { id: 'split', title: 'Automatic cut', text: 'The payment splits itself. Only you can open your share.' },
  { id: 'route', title: 'Hidden route', text: 'In private mode, Nym hides your internet address.' },
];

/** The place for one 3D object. Without 3D it shows a still image of the same object. */
function Picture({ id, label, still }: { id: string; label?: string; still?: string | false }) {
  const named = label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true };
  return (
    <div className="pic" data-3d={id} {...named}>
      {still && <img src={`/still/${still}.webp`} alt="" />}
    </div>
  );
}

/** Loads the 3D after the text is on screen. */
function useWorld() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const world = useRef<HomeWorld>(undefined);
  const [show, setShow] = useState<'nothing' | '3d' | 'stills'>('nothing');
  useEffect(() => {
    let left = false;
    const stills = () => {
      world.current = undefined;
      if (!left) setShow('stills');
    };
    const timer = setTimeout(stills, TOO_SLOW);
    const load = async () => {
      const el = canvas.current;
      const page = el?.closest<HTMLElement>('.home');
      if (!el || !page) return;
      try {
        const { startHome } = await import('./world/home.js');
        if (left) return;
        const started = await startHome(el, page, stills);
        // The page can be closed while the 3D was getting ready.
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        if (left) {
          started.stop();
          return;
        }
        world.current = started;
        setShow('3d');
      } catch {
        stills();
      } finally {
        clearTimeout(timer);
      }
    };
    // Two frames later the browser has drawn the text.
    requestAnimationFrame(() => requestAnimationFrame(() => void load()));
    return () => {
      left = true;
      clearTimeout(timer);
      world.current?.stop();
      world.current = undefined;
    };
  }, []);
  return { canvas, world, show };
}

/** Sections below the screen rise a little when they come into view. */
function useRise() {
  const main = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!main.current || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const watch = new IntersectionObserver(
      (entries) => {
        for (const { isIntersecting, target } of entries)
          if (isIntersecting) {
            target.classList.remove('wait');
            watch.unobserve(target);
          }
      },
      { rootMargin: '0px 0px -12% 0px' },
    );
    for (const el of main.current.querySelectorAll('.rise'))
      if (el.getBoundingClientRect().top > innerHeight) {
        el.classList.add('wait');
        watch.observe(el);
      }
    return () => {
      watch.disconnect();
    };
  }, []);
  return main;
}

const Try = ({ children }: { children: ReactNode }) => (
  <div className="buttons">
    <a className="button" href="/demo">
      Try the demo
    </a>
    {children}
  </div>
);

function Fee({ world, isFlat }: { world: { current?: HomeWorld }; isFlat: boolean }) {
  const [percent, setPercent] = useState(4);
  const mine = percent * 100;
  return (
    <section className="fee">
      <h2 className="rise">See how big your slice is.</h2>
      {isFlat ? (
        <div className="flat-bar" role="img" aria-label="A bar cut to scale. The gold part is your share.">
          <span style={{ flexGrow: 99 - percent }} />
          <span style={{ flexGrow: percent }} />
          <span style={{ flexGrow: 1 }} />
        </div>
      ) : (
        <Picture id="fee" label="A bar cut to scale. The gold part is your share." />
      )}
      <div className="control">
        <div>
          <label htmlFor="fee">
            Move the cut. The introducer gets <b>{percent}%</b> of a $10,000 payment.
          </label>
          <input
            id="fee"
            type="range"
            min="1"
            max="20"
            value={percent}
            style={{ '--fill': `${String(((percent - 1) / 19) * 100)}%` } as CSSProperties}
            onChange={(e) => {
              const next = Number(e.target.value);
              setPercent(next);
              world.current?.fee(next / 100);
            }}
          />
        </div>
        <div className="sum" role="status">
          <div>
            <span>You</span>
            <b className="mine">{money(mine)}</b>
          </div>
          <div>
            <span>Firm</span>
            <b>{money(9_900 - mine)}</b>
          </div>
          <div>
            <span>Client</span>
            <b>$100</b>
          </div>
        </div>
      </div>
      <p className="lead">
        Drawn to scale. Each firm sets its fee once, and it can't be changed later. In our demo it's 4%.
      </p>
    </section>
  );
}

function Boxes({ world, isFlat }: { world: { current?: HomeWorld }; isFlat: boolean }) {
  const [game, setGame] = useState<{ win: 0 | 1; picked: 0 | 1 }>();
  const first = useRef<HTMLButtonElement>(null);
  const again = useRef<HTMLButtonElement>(null);
  const moved = useRef(false);
  const pick = (picked: 0 | 1) => {
    const win = Math.random() < 0.5 ? 0 : 1;
    moved.current = true;
    setGame({ win, picked });
    world.current?.open(win);
  };
  const close = () => {
    setGame(undefined);
    world.current?.close();
  };
  // The pressed button goes away, so the keyboard position moves to the button that replaces it.
  useEffect(() => {
    if (moved.current) (game ? again : first).current?.focus();
  }, [game]);
  const text = !game
    ? 'One box holds $40. The other is empty.'
    : game.picked === game.win
      ? 'Lucky guess. From outside, the boxes are identical.'
      : 'Empty. From outside, the boxes are identical.';
  const still = !game ? 'boxes' : game.win === 0 ? 'boxes-left' : 'boxes-right';
  return (
    <section className="guess">
      <h2 className="rise">Which one has the money?</h2>
      <p className="lead" role="status">
        {text}
      </p>
      <Picture
        id="boxes"
        label={game ? 'Two open boxes. One holds a gold bar.' : 'Two identical black boxes.'}
        still={isFlat && still}
      />
      <div className="buttons">
        {game ? (
          <button ref={again} className="button second" type="button" onClick={close}>
            Close the boxes
          </button>
        ) : (
          <>
            <button
              ref={first}
              className="button second"
              type="button"
              onClick={() => {
                pick(0);
              }}
            >
              Open left
            </button>
            <button
              className="button second"
              type="button"
              onClick={() => {
                pick(1);
              }}
            >
              Open right
            </button>
          </>
        )}
      </div>
      <p className="fact">
        This is a game, but the point is real. We compared 4 winning and 16 losing claims on the testnet. Every public
        step was the same, and so was the network fee.{' '}
        <a className="go" href="/proof">
          Check it yourself
        </a>
      </p>
    </section>
  );
}

export function Home() {
  const { canvas, world, show } = useWorld();
  const main = useRise();
  const isFlat = show === 'stills';
  return (
    <Page className={show === '3d' ? 'home is-deep' : 'home'}>
      <div className="sky" aria-hidden="true">
        <canvas ref={canvas} />
      </div>
      <div ref={main}>
        <section className="hero">
          <div>
            <h1>
              <span>Introduce in secret.</span> <span>Still get your cut.</span>
            </h1>
            <p>Seal a client's name and let the client confirm you. When they pay, your fee is paid automatically.</p>
            <Try>
              <a className="button second" href="/introduce">
                Seal a name
              </a>
            </Try>
          </div>
          <Picture
            id="hero"
            label="A gold bar is sealed in black glass and cut in three. Only your slice opens, and it says $400."
            still={isFlat && 'hero'}
          />
        </section>

        <section className="problem-story">
          <div className="rise">
            <h2>They took the client. You got a thank you.</h2>
            <p className="lead">
              Once a firm knows the name, it can go straight to the client and skip you. Put the name on a public list
              to prove it was yours, and anyone can take the lead.
            </p>
          </div>
          <div
            className="chat rise"
            role="img"
            aria-label="A chat: the firm asks for a client, thanks you, and never answers about your fee."
          >
            <p className="them">Know anyone who needs a new website?</p>
            <p className="me">Yes! Talk to Harbor Studio.</p>
            <p className="them">Great intro, thanks. We'll take it from here.</p>
            <small>Three weeks later</small>
            <p className="me">Hi! Did they sign? About my fee...</p>
            <small className="seen">Seen</small>
          </div>
        </section>

        <section>
          <h2 className="rise">Four parts keep you in the deal.</h2>
          <div className="four">
            {PARTS.map(({ id, title, text }) => (
              <div className="rise" key={id}>
                <Picture id={id} still={isFlat && id} />
                <h3>{title}</h3>
                <p>{text}</p>
              </div>
            ))}
          </div>
        </section>

        <Fee world={world} isFlat={isFlat} />
        <Boxes world={world} isFlat={isFlat} />

        <section className="end">
          <div>
            <h2 className="rise">Seal it. Get confirmed. Then tell the firm.</h2>
            <Try>
              <a className="button second" href={CODE}>
                Read the code
              </a>
            </Try>
            <p className="limit">
              What it can't do: if the firm and the client pay each other outside CutIn, it can't see that. The client's
              cashback is a reason to stay. A dishonest client can also name its own second wallet and keep your cut.
              Wallet addresses stay public.
            </p>
          </div>
          <Picture id="end" label="A slice of gold that says: your cut." still={isFlat && 'end'} />
        </section>
      </div>
    </Page>
  );
}
