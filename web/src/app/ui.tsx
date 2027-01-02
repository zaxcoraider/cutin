// The parts that the three wallet pages share: choosing a wallet, waiting, and problems.
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { type Hex, formatEther } from 'viem';

import { ENOUGH_GAS, type HelpAnswer, type HelpError, type HelpKind } from '../../../shared/help.js';
import { Page } from '../parts.js';
import { AppError, type Done, arrived, forgetSending, fresh, problemOf, pub, resume, sendingOf } from './chain.js';
import { SIMULATED, chain, explorer } from './config.js';
import { PRIVATE } from './private.js';
import { Connecting, PrivateOffer, PrivateOn, RouteLost } from './private-ui.js';
import { OwnWalletHelp } from './phone.js';
import { privateWallet } from './private-wallet.js';
import { load, save } from './store.js';
import {
  type Found,
  type Role,
  type Wallet,
  browserWallet,
  chainOf,
  findWallets,
  slot,
  switchChain,
  testWallet,
} from './wallet.js';
import { warm } from './zama.js';

export const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;
/** In private mode this is no link: opening it would show BscScan the wallet together with the visitor's own address. */
export const Address = ({ of }: { of: Hex }) =>
  PRIVATE ? (
    <span title={of}>{short(of)}</span>
  ) : (
    <a href={explorer('address', of)} target="_blank" rel="noreferrer">
      {short(of)}
    </a>
  );
export const day = (seconds: bigint | number) =>
  new Date(Number(seconds) * 1000).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
export const usd = (units: bigint) =>
  (Number(units) / 1e6).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
export const bnb = (wei: bigint) => Number(formatEther(wei)).toFixed(4).replace(/0+$/, '').replace(/\.$/, '');

const REASONS: Record<string, string> = {
  TooManyIntroductions:
    'This wallet already has the most sealed names it can have. Take back the deposit of an expired one first.',
  CompanyAlreadyJoined: 'This company already joined with another wallet.',
  AlreadyClient: 'That wallet already belongs to a client.',
  SignatureExpired: 'The proof is more than 15 minutes old. Prove the company again.',
  StillChecking: 'The sealed names are not all compared yet. Compare them first.',
  NothingDue: 'Everybody was already paid. Reload the page to see the latest state.',
  NoLinkOffer: 'This offer was taken back.',
  NotExpired: 'This name has not expired yet, so the deposit has to stay.',
  AlreadyRefunded: 'This deposit was already paid back.',
};
const PROBLEMS: Record<AppError['code'], string> = {
  REJECTED: 'You said no in your wallet, so nothing was sent. Press the button again when you are ready.',
  NO_GAS: 'This wallet has too little test BNB for this. Press "Get more" next to your balance, then try again.',
  WRONG_NETWORK: `Your wallet is on another network. Switch it to ${chain.name}, then try again.`,
  NETWORK: PRIVATE
    ? "Nym isn't answering. We stopped, so your address wasn't shown. Nothing is lost. Reload the page to connect again."
    : "The test network isn't answering. Nothing is lost. Wait a moment, then try again.",
  NOT_ALLOWED:
    'Your wallet does not let this page use this account, so nothing was sent. Press "Change wallet", then connect this account again.',
  UNSTEADY:
    'This wallet does not sign the same way every time, so you could lose your private wallet. Nothing was done. Use another wallet, like MetaMask or Rabby.',
  WALLET: 'Your wallet gave an error.',
  SLOW: 'Your transaction was sent, but the network has not confirmed it yet. Check again in a moment. Do not send it twice.',
  FAILED: 'The contract refused this, so nothing changed. Reload the page to see the latest state.',
  BUSY: 'Another tab is using this wallet. Finish there first.',
  UNSURE: 'We can’t see how your last transaction ended. Press "Check again".',
  CANCELLED: 'That transaction was cancelled or replaced in your wallet, so it did not count. You can try again.',
  NO_STORAGE:
    'This browser does not let the page save anything, so a refresh could lose your place. Use a normal window.',
  UNREADABLE: 'Zama has not opened this amount yet. It stays safe on the network. Try again in a minute.',
  UNSEALED: 'Sealing did not work, so nothing was sent. Check your connection, then try again.',
};
export const textOf = ({ code, detail }: AppError) =>
  code === 'WALLET' && detail
    ? `Your wallet gave an error: ${detail}`
    : ((detail && REASONS[detail]) ?? PROBLEMS[code]);

export const READING = PRIVATE
  ? 'Reading the network. In private mode this can take a minute.'
  : 'Reading the network.';

/** One action at a time, with what is being waited for and what went wrong. */
export function useWork() {
  const [working, setWorking] = useState<{ text: string; usual: string; since: number }>();
  const [problem, setProblem] = useState<AppError>();
  const busy = useRef(false);
  const say = useCallback((text: string, usual: string) => {
    setWorking((w) => ({ text, usual, since: w?.since ?? Date.now() }));
  }, []);
  /** True when it worked. */
  const run = useCallback(
    async (text: string, usual: string, work: () => Promise<unknown>) => {
      if (busy.current) return false;
      busy.current = true;
      setProblem(undefined);
      say(text, usual);
      try {
        await work();
        return true;
      } catch (error) {
        setProblem(problemOf(error));
        return false;
      } finally {
        busy.current = false;
        setWorking(undefined);
      }
    },
    [say],
  );
  return { working, problem, setProblem, run, say };
}
export type Work = ReturnType<typeof useWork>;

export function Status({ work, children }: { work: Work; children?: ReactNode }) {
  const { working, problem } = work;
  const [now, setNow] = useState(Date.now);
  const isWorking = working !== undefined;
  useEffect(() => {
    if (!isWorking) return;
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1_000);
    return () => {
      clearInterval(timer);
    };
  }, [isWorking]);
  return (
    <div role="status" className="status">
      {working && (
        <p>
          {working.text}{' '}
          {PRIVATE ? 'In private mode this can take a minute or longer.' : `This usually takes ${working.usual}.`}{' '}
          <span aria-hidden="true">{Math.max(0, Math.round((now - working.since) / 1_000))} seconds so far.</span>
        </p>
      )}
      {!working && problem && (
        <div className="problem">
          <p>{textOf(problem)}</p>
        </div>
      )}
      {!working && !problem && children}
    </div>
  );
}

export function Button({
  work,
  second,
  label,
  onPress,
  children,
}: {
  work: Work;
  second?: boolean;
  /** For screen readers, when the words on the button are not enough. */
  label?: string;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={second ? 'button second' : 'button'}
      aria-label={label}
      aria-disabled={work.working !== undefined}
      onClick={() => {
        if (!work.working) onPress();
      }}
    >
      {children}
    </button>
  );
}

/** A link to send to one person. */
export function Share({ link, children }: { link: string; children: string }) {
  const [copied, setCopied] = useState<boolean>();
  return (
    <>
      <pre>{link}</pre>
      <button
        type="button"
        className="button second"
        onClick={() => {
          navigator.clipboard.writeText(link).then(
            () => {
              setCopied(true);
            },
            () => {
              setCopied(false);
            },
          );
        }}
      >
        {children}
      </button>
      <p role="status" className="muted">
        {copied === undefined ? '' : copied ? 'Copied.' : 'Copying did not work. Select the link and copy it yourself.'}
      </p>
    </>
  );
}

const HELP: Record<HelpError, string> = {
  BAD_REQUEST: 'That did not work. Reload the page and try again.',
  TOO_MANY_REQUESTS: 'You already got a lot of test money. Try again later.',
  ALREADY: 'This wallet already has enough.',
  EMPTY: 'Our test wallet is empty right now. Get free test BNB from the BNB Chain faucet instead.',
  TRY_AGAIN: 'The test network did not answer. Try again in a moment.',
};
/** Undefined when it worked, otherwise what to tell the visitor. */
export async function askHelp(kind: HelpKind, wallet: Hex): Promise<string | undefined> {
  try {
    const res = await fetch('/api/wallet/help', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ wallet, kind }),
    });
    const answer = (await res.json()) as Partial<HelpAnswer> & { error?: HelpError };
    if (answer.error) return HELP[answer.error];
    if (answer.hash) await arrived(answer.hash as Hex);
    return undefined;
  } catch {
    return HELP.TRY_AGAIN;
  }
}

export type Ready = {
  wallet: Wallet;
  work: Work;
  balance: bigint;
  /** Goes up whenever something may have changed on the network. */
  version: number;
  refresh: () => void;
};
type Props = {
  role: Role;
  title: string;
  lead: string;
  /** What the visitor sees before choosing a wallet. */
  before?: ReactNode;
  /** The private link this visitor came with, to open the page again somewhere else. */
  link?: string;
  /** An earlier transaction was finished after a refresh. */
  onResumed?: (done: Done, wallet: Wallet) => void;
  children: (ready: Ready) => ReactNode;
};
const LOW = 200_000_000_000_000n; // 0.0002 test BNB, enough for several transactions

const TABS: { role: Role; href: string; label: string }[] = [
  { role: 'introducer', href: '/introduce', label: 'Introducer' },
  { role: 'client', href: '/client', label: 'Client' },
  { role: 'firm', href: '/firm', label: 'Firm' },
];

export function WalletPage(props: Props) {
  const [isReady, setReady] = useState(!PRIVATE);
  const ready = useCallback(() => {
    setReady(true);
  }, []);
  if (isReady) return <WalletSteps {...props} />;
  return (
    <Frame {...props}>
      <div className="desk">
        <Connecting onReady={ready} />
      </div>
    </Frame>
  );
}

/** What every wallet page shows at the top. */
const Frame = ({ role, title, lead, children }: Pick<Props, 'role' | 'title' | 'lead'> & { children: ReactNode }) => (
  <Page here="use">
    <div className="mode">
      <p>{SIMULATED ? 'Local simulator. Nothing here is real.' : 'BNB Smart Chain testnet. Test money only.'}</p>
      <nav className="switch" aria-label="Who you are">
        {TABS.map((t) => (
          <a key={t.role} href={t.href} aria-current={t.role === role ? 'true' : undefined}>
            {t.label}
          </a>
        ))}
      </nav>
    </div>
    <section className="intro">
      <h1>{title}</h1>
      <p className="lead">{lead}</p>
    </section>
    {children}
  </Page>
);

function WalletSteps({ role, title, lead, before, link, onResumed, children }: Props) {
  const [found, setFound] = useState<Found[]>([]);
  const [wallet, setWallet] = useState<Wallet>();
  const [wrongChain, setWrongChain] = useState(false);
  const [balance, setBalance] = useState<bigint>();
  const [version, setVersion] = useState(0);
  const [helpText, setHelpText] = useState<string>();
  const [isUnsure, setUnsure] = useState(false);
  const work = useWork();
  const { run, setProblem } = work;
  const refresh = useCallback(() => {
    setVersion((v) => v + 1);
  }, []);
  const resumed = useRef(onResumed);
  resumed.current = onResumed;

  useEffect(() => findWallets(setFound), []);
  // Use the same wallet as last time, without asking.
  const choice = load<string>(`wallet:${slot(role)}`);
  useEffect(() => {
    if (wallet) return;
    if (choice === 'test') setWallet(testWallet(role, false));
    const known = found.find((f) => f.id === choice);
    if (known && !PRIVATE)
      void browserWallet(known, false)
        .then(setWallet)
        .catch(() => undefined);
  }, [found, choice, role, wallet]);

  // The visitor can change account or network inside their wallet at any time.
  useEffect(() => {
    if (wallet?.kind !== 'browser') return;
    const known = found.find((f) => f.id === choice);
    if (!known) return;
    const changed = () => {
      void browserWallet(known, false).then(setWallet);
    };
    known.provider.on('accountsChanged', changed);
    known.provider.on('chainChanged', changed);
    return () => {
      known.provider.removeListener('accountsChanged', changed);
      known.provider.removeListener('chainChanged', changed);
    };
  }, [wallet?.kind, found, choice]);

  useEffect(() => {
    if (!wallet) return;
    let old = false;
    void chainOf(wallet).then(
      (id) => {
        if (!old) setWrongChain(id !== chain.id);
      },
      () => undefined,
    );
    fresh((at) => pub.getBalance({ address: wallet.address, ...at })).then(
      (b) => {
        if (!old) setBalance(b);
      },
      (error: unknown) => {
        if (!old) setProblem(problemOf(error));
      },
    );
    return () => {
      old = true;
    };
  }, [wallet, version, setProblem]);

  useEffect(() => {
    if (wallet && role !== 'firm') warm(wallet);
  }, [wallet, role]);

  const pickUp = useCallback(
    async (w: Wallet) => {
      if (!sendingOf(w.address)) return;
      let unsure = false;
      await run('Finishing your last transaction.', 'a few seconds', async () => {
        try {
          const done = await resume(w.address);
          if (done) resumed.current?.(done, w);
        } catch (error) {
          if (!(error instanceof AppError) || error.code !== 'UNSURE') throw error;
          unsure = true;
        }
      });
      setUnsure(unsure);
      refresh();
    },
    [run, refresh],
  );
  useEffect(() => {
    if (wallet) void pickUp(wallet);
  }, [wallet, pickUp]);

  const useTest = () => {
    const made = testWallet(role, true);
    if (!made) {
      setProblem(new AppError('NO_STORAGE'));
      return;
    }
    save(`wallet:${slot(role)}`, 'test');
    setWallet(made);
  };
  const useBrowser = (f: Found) =>
    void run(`Waiting for ${f.name}.`, 'until you answer there', async () => {
      const chosen = PRIVATE
        ? await privateWallet(f, (text) => {
            work.say(text, 'until you answer there');
          })
        : await browserWallet(f, true);
      if (!chosen) return;
      save(`wallet:${slot(role)}`, f.id);
      setWallet(chosen);
    });
  const leave = () => {
    save(`wallet:${slot(role)}`, undefined);
    setWallet(undefined);
    setBalance(undefined);
    setWrongChain(false);
    setHelpText(undefined);
    setUnsure(false);
    setProblem(undefined);
  };
  const getGas = (address: Hex) =>
    void run('Sending you a little test BNB.', 'about 5 seconds', async () => {
      setHelpText(await askHelp('gas', address));
      refresh();
    });

  return (
    <Frame {...{ role, title, lead }}>
      <div className="desk">
        <div className="work">
          {before}
          {!wallet && (
            <section className="panel" aria-labelledby="choose-wallet">
              <h2 id="choose-wallet">Choose a wallet</h2>
              {found.length > 0 && (
                <>
                  {PRIVATE && (
                    <p className="measure">
                      Your wallet only signs a message. That opens a separate private wallet, and only your signature
                      can open it again. Nothing on the blockchain links the two. We never get the key of your own
                      wallet.
                    </p>
                  )}
                  <div className="wallets">
                    {found.map((f) => (
                      <Button
                        key={f.id}
                        work={work}
                        label={`Use my wallet: ${f.name}`}
                        onPress={() => {
                          useBrowser(f);
                        }}
                      >
                        {f.name}
                      </Button>
                    ))}
                  </div>
                </>
              )}
              {role !== 'firm' && (
                <>
                  {found.length > 0 && <h3>No wallet?</h3>}
                  <Button work={work} second={found.length > 0} onPress={useTest}>
                    Make a test wallet here
                  </Button>
                  <p className="muted">
                    Nothing to install. It is made in this page and stored only in this browser. Test money only.
                  </p>
                </>
              )}
              {found.length === 0 && <OwnWalletHelp link={link} />}
              <Status work={work} />
            </section>
          )}
          {wallet && (
            <>
              <section className="panel wallet" aria-label="Your wallet">
                <p>
                  <strong>{wallet.name}</strong> <Address of={wallet.address} />
                  {wallet.kind === 'test' && (
                    <span className="muted">
                      {wallet.from
                        ? ` Opened with your ${wallet.from.name} signature. Test money only`
                        : ' Test money only, kept in this browser'}
                    </span>
                  )}
                </p>
                <p>
                  {balance === undefined ? 'Reading the balance.' : `${bnb(balance)} test BNB`}
                  {balance !== undefined && balance >= LOW && balance < ENOUGH_GAS && (
                    <button
                      className="link"
                      type="button"
                      aria-disabled={work.working !== undefined}
                      onClick={() => {
                        if (!work.working) getGas(wallet.address);
                      }}
                    >
                      Get more
                    </button>
                  )}
                  <button className="link" type="button" onClick={leave}>
                    Change wallet
                  </button>
                </p>
              </section>
              {helpText && balance !== undefined && balance >= LOW && <p className="muted">{helpText}</p>}
              {balance === undefined && work.problem && (
                <section className="panel">
                  <Status work={work} />
                  <Button
                    work={work}
                    onPress={() => {
                      setProblem(undefined);
                      refresh();
                    }}
                  >
                    Read again
                  </Button>
                </section>
              )}
              {wrongChain ? (
                <section className="panel">
                  <h2>Your wallet is on another network</h2>
                  <p>CutIn only works on {chain.name}. Your money on other networks is not touched.</p>
                  <Button
                    work={work}
                    onPress={() =>
                      void run(`Waiting for ${wallet.name}.`, 'until you answer there', async () => {
                        await switchChain(wallet);
                        refresh();
                      })
                    }
                  >
                    Switch to {chain.name}
                  </Button>
                  <Status work={work} />
                </section>
              ) : isUnsure || work.problem?.code === 'WALLET' ? (
                <section className="panel">
                  <h2>Check your wallet first</h2>
                  <Status work={work} />
                  <p className="measure">
                    We can't see how your last transaction ended. If {wallet.name} still shows a question, reject it. If
                    you already confirmed, sped up or cancelled one, wait a few seconds, then look at your{' '}
                    <a href={explorer('address', wallet.address)} target="_blank" rel="noreferrer">
                      latest transactions
                    </a>
                    . That way nothing is sent twice.
                  </p>
                  <Button
                    work={work}
                    onPress={() => {
                      forgetSending(wallet.address);
                      setUnsure(false);
                      setProblem(undefined);
                      refresh();
                    }}
                  >
                    I checked, continue
                  </Button>
                </section>
              ) : balance !== undefined && balance < LOW && !sendingOf(wallet.address) ? (
                <section className="panel">
                  <h2>First, a little test BNB</h2>
                  <p>It pays the network fees and has no real value.</p>
                  <Button
                    work={work}
                    onPress={() => {
                      getGas(wallet.address);
                    }}
                  >
                    Get free test BNB
                  </Button>
                  <Status work={work}>{helpText && <p>{helpText}</p>}</Status>
                  {helpText && !PRIVATE && (
                    <p>
                      <a href="https://www.bnbchain.org/en/testnet-faucet" target="_blank" rel="noreferrer">
                        BNB Chain faucet
                      </a>
                    </p>
                  )}
                </section>
              ) : (
                balance !== undefined && (
                  <>
                    {sendingOf(wallet.address) && !work.working && (
                      <section className="panel">
                        <h2>A transaction is still on its way</h2>
                        <Status work={work} />
                        <Button work={work} onPress={() => void pickUp(wallet)}>
                          Check again
                        </Button>
                      </section>
                    )}
                    {children({ wallet, work, balance, version, refresh })}
                  </>
                )
              )}
            </>
          )}
        </div>
        {PRIVATE ? (
          <aside className="is-on">
            <PrivateOn />
            <RouteLost />
          </aside>
        ) : (
          !SIMULATED &&
          role !== 'firm' && (
            <aside>
              <PrivateOffer />
            </aside>
          )
        )}
      </div>
    </Frame>
  );
}
