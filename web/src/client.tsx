import { useCallback, useEffect, useRef, useState } from 'react';
import { type Hex, encodeFunctionData, isAddress, zeroHash } from 'viem';

import { readAmount } from '../../shared/amount.js';
import { TEST_DOLLARS } from '../../shared/help.js';
import { DomainError, normalizeDomain } from '../../shared/identity.js';
import { type At, clientOf, cutIn, fresh, inGroups, newest, problemOf, pub, send, sendTogether } from './app/chain.js';
import { CUTIN, TOKEN, cutInAbi, here, tokenAbi } from './app/config.js';
import { load, save } from './app/store.js';
import type { Wallet } from './app/wallet.js';
import { Address, Button, type Ready, Status, WalletPage, askHelp, usd } from './app/ui.js';
import { open, openAhead, seal, sealAhead } from './app/zama.js';

const CHECKS = 25n; // the most the contract compares in one transaction
const CLAIMS = 8n; // the most it pays out in one transaction

/** Until when this page knows that CutIn may move a wallet's test dollars, in milliseconds. */
const allowedUntil = new Map<Hex, number>();
/** Lets CutIn move this wallet's test dollars for one hour, unless it already may. */
async function allow(wallet: Wallet, before: () => void = () => undefined) {
  const { address } = wallet;
  if ((allowedUntil.get(address) ?? 0) > Date.now()) return;
  const isAllowed = await fresh((at) =>
    pub.readContract({ address: TOKEN, abi: tokenAbi, functionName: 'isOperator', args: [address, CUTIN], ...at }),
  );
  if (isAllowed) return;
  before();
  const { timestamp } = await pub.getBlock();
  await send(wallet, 'allow', {
    to: TOKEN,
    data: encodeFunctionData({
      abi: tokenAbi,
      functionName: 'setOperator',
      args: [CUTIN, Number(timestamp) + 3_600],
    }),
  });
  allowedUntil.set(address, Date.now() + 50 * 60_000);
}

type State = {
  id?: bigint;
  main?: Hex;
  start: bigint;
  upTo: bigint;
  checked: bigint;
  cashback: Hex;
  balance: Hex;
  feeBps: bigint;
  cashbackBps: bigint;
  offers: bigint[];
  /** Offers this wallet made that nobody accepted yet. */
  offered: Hex[];
};
/** Saved when a payment is confirmed, so a refresh cannot make the page forget that others still have to be paid. */
type Due = { next?: string };
const dueKey = (id: bigint) => here('due', String(id));
const offeredKey = (address: Hex) => here('offered', address);
/** The web address of a proof file that the visitor should still delete. */
const fileKey = (address: Hex) => here('file', address);

async function readState(address: Hex, at: At): Promise<State> {
  const [id, balance, feeBps, cashbackBps] = await Promise.all([
    clientOf(address, at),
    pub.readContract({ address: TOKEN, abi: tokenAbi, functionName: 'confidentialBalanceOf', args: [address], ...at }),
    pub.readContract({ ...cutIn, functionName: 'feeBps', ...at }),
    pub.readContract({ ...cutIn, functionName: 'cashbackBps', ...at }),
  ]);
  const base = { balance, feeBps, cashbackBps, offers: [], offered: [] };
  if (id === undefined) {
    const count = await pub.readContract({ ...cutIn, functionName: 'clientCount', ...at });
    const asked = await inGroups(newest(count), async (client) => ({
      client,
      isOffered: await pub.readContract({ ...cutIn, functionName: 'linkOffered', args: [address, client], ...at }),
    }));
    const offers = asked.filter((a) => a.isOffered).map((a) => a.client);
    return { ...base, offers, start: 0n, upTo: 0n, checked: 0n, cashback: zeroHash };
  }
  const [[main, , start, upTo, checked], cashback, stillOffered] = await Promise.all([
    pub.readContract({ ...cutIn, functionName: 'clientInfo', args: [id], ...at }),
    pub.readContract({ ...cutIn, functionName: 'unpaidCashbackOf', args: [id], ...at }),
    Promise.all(
      (load<Hex[]>(offeredKey(address)) ?? []).map(async (wallet) =>
        (await pub.readContract({ ...cutIn, functionName: 'linkOffered', args: [wallet, id], ...at })) ? [wallet] : [],
      ),
    ),
  ]);
  return { ...base, id, main, start, upTo, checked, cashback, offered: stillOffered.flat() };
}

export const Client = () => (
  <WalletPage
    role="client"
    title="Pay in private, get cashback"
    lead="Prove which company you are, pay the firm through CutIn, and get 1% back if somebody introduced you."
    onResumed={({ kind, note }) => {
      if (kind === 'all claims' && note) save(dueKey(BigInt(note)), undefined);
      if (kind === 'pay' && note) save(dueKey(BigInt(note)), {} satisfies Due);
    }}
  >
    {(ready) => <ClientSteps key={ready.wallet.address} {...ready} />}
  </WalletPage>
);

function ClientSteps(ready: Ready) {
  const { wallet, work, version, refresh } = ready;
  const { address } = wallet;
  const [state, setState] = useState<State>();
  const { run, setProblem } = work;
  const [done, setDone] = useState('');

  useEffect(() => {
    let old = false;
    fresh((at) => readState(address, at)).then(
      (s) => {
        if (!old) setState(s);
      },
      (error: unknown) => {
        if (!old) setProblem(problemOf(error));
      },
    );
    return () => {
      old = true;
    };
  }, [address, version, setProblem]);

  /** Runs one action, shows how it ended and reads the network again. */
  const act = useCallback(
    async (text: string, usual: string, work: () => Promise<unknown>, after: string) => {
      setDone('');
      const ok = await run(text, usual, work);
      if (ok) setDone(after);
      refresh();
      return ok;
    },
    [run, refresh],
  );

  if (!state)
    return (
      <section className="panel">
        <Status work={work}>
          <p>Reading the network.</p>
        </Status>
        <button className="link flat" type="button" onClick={refresh}>
          Read again
        </button>
      </section>
    );
  const { id } = state;
  if (id === undefined) return <Join {...ready} state={state} act={act} done={done} />;
  const reminder = <DeleteFile address={address} />;
  if (state.checked < state.upTo) {
    const left = Number(state.upTo - state.checked);
    return (
      <>
        {reminder}
        <section className="panel">
          <p className="muted">Step 2 of 3</p>
          <h2>Compare the sealed names</h2>
          <p className="measure">
            You joined. Now the contract compares your company with {left} sealed {left === 1 ? 'name' : 'names'},
            without opening any of them. Nobody sees the result.
          </p>
          <Button
            work={work}
            onPress={() =>
              void act(
                'Comparing the sealed names.',
                'a few seconds',
                async () => {
                  for (let at = state.checked; at < state.upTo; at += CHECKS)
                    await send(wallet, 'check', {
                      to: CUTIN,
                      data: encodeFunctionData({ abi: cutInAbi, functionName: 'check', args: [id, CHECKS] }),
                    });
                },
                'All names are compared. The result is sealed.',
              )
            }
          >
            Compare the names
          </Button>
          <Status work={work}>{done && <p>{done}</p>}</Status>
        </section>
      </>
    );
  }
  return (
    <>
      {reminder}
      <Pay {...ready} id={id} state={state} act={act} done={done} />
    </>
  );
}

/** The file did its job when the company joined. Until it is gone, anyone who opens it sees that the company uses CutIn. */
function DeleteFile({ address }: { address: Hex }) {
  const [url, setUrl] = useState(() => load<string>(fileKey(address)));
  if (!url) return null;
  return (
    <section className="panel" aria-labelledby="file-title">
      <h2 id="file-title">You joined. Now delete the proof file</h2>
      <p className="measure">
        It is not needed any more. While it is online, anyone who opens it can see that your company uses CutIn.
      </p>
      <pre>{url}</pre>
      <button
        type="button"
        className="button second"
        onClick={() => {
          save(fileKey(address), undefined);
          setUrl(undefined);
        }}
      >
        I deleted it
      </button>
    </section>
  );
}

type Act = (text: string, usual: string, work: () => Promise<unknown>, after: string) => Promise<boolean>;
type StepProps = Ready & { state: State; act: Act; done: string };

type Started = { domain: string; token: string; until: number; file: { url: string; content: string } | null };
type Confirmed = { encryptedId: Hex; proof: Hex; companyTag: Hex; expiry: number; signature: Hex };
const IDENTITY: Record<string, string> = {
  INVALID_DOMAIN: 'That is not a website name. Type something like acme.com.',
  FREE_EMAIL_PROVIDER: 'Anyone can have an address there. Use the company’s own website.',
  NOT_A_PRETEND_COMPANY: 'Pretend company names must end in .example.',
  PRETEND_COMPANY: 'Names that end in .example are pretend companies. Choose "A pretend company".',
  TOKEN_INVALID: 'This proof belongs to another wallet or website. Start again.',
  TOKEN_EXPIRED: 'This proof is too old. Start again to get a new file.',
  FILE_NOT_FOUND: 'We did not find the file yet. Check its address, then try again.',
  FILE_WRONG: 'We found the file, but its text is different. Copy the text again.',
  SITE_REDIRECTS:
    'The website sends us to another address, and www does not work either. The file must open without a redirect.',
  SITE_UNREACHABLE: 'We could not open the website. Check that it is online, then try again.',
  COMPANY_ALREADY_JOINED: 'This company already joined. Use the wallet it joined with, or ask it to link yours.',
  WALLET_ALREADY_JOINED: 'This wallet already belongs to a client. Reload the page.',
  TOO_MANY_REQUESTS: 'Too many tries this hour. Try again later.',
};
async function askIdentity<T>(name: 'start' | 'confirm', body: object): Promise<T | { error: string }> {
  try {
    const res = await fetch(`/api/identity/${name}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const answer = (await res.json()) as T & { error?: string };
    return answer.error ? { error: IDENTITY[answer.error] ?? 'Our server is busy. Try again in a moment.' } : answer;
  } catch {
    return { error: 'We could not reach our server. Check your connection, then try again.' };
  }
}
const hasError = (answer: object): answer is { error: string } => 'error' in answer;

function Join({ wallet, work, state, act, done }: StepProps) {
  const { address } = wallet;
  const proofKey = here('proof', address);
  const [isPretend, setPretend] = useState(true);
  const [text, setText] = useState(() => `harbor-studio-${String(1000 + Math.floor(Math.random() * 9000))}.example`);
  const [started, setStarted] = useState(() => {
    const saved = load<Started>(proofKey);
    return saved && saved.until > Date.now() ? saved : undefined;
  });
  const [problem, setProblem] = useState('');
  const mode = isPretend ? 'pretend' : 'website';

  const join = async (domain: string, token: string, mode: string) => {
    setProblem('');
    await act(
      'Proving the company and sealing its name.',
      'about 20 seconds',
      async () => {
        const answer = await askIdentity<Confirmed>('confirm', { domain, wallet: address, token, mode });
        if (hasError(answer)) {
          setProblem(answer.error);
          return;
        }
        const { encryptedId, proof, companyTag, expiry, signature } = answer;
        await send(wallet, 'join', {
          to: CUTIN,
          data: encodeFunctionData({
            abi: cutInAbi,
            functionName: 'join',
            args: [encryptedId, proof, companyTag, BigInt(expiry), signature],
          }),
        });
        if (started?.file) save(fileKey(address), started.file.url);
        save(proofKey, undefined);
      },
      '',
    );
  };
  const start = async () => {
    setProblem('');
    let domain: string;
    try {
      domain = normalizeDomain(text);
    } catch (error) {
      setProblem(IDENTITY[error instanceof DomainError ? error.code : 'INVALID_DOMAIN']);
      return;
    }
    const answer = await askIdentity<Started & { expiresIn: number }>('start', { domain, wallet: address, mode });
    if (hasError(answer)) {
      setProblem(answer.error);
      return;
    }
    const next = { ...answer, until: Date.now() + answer.expiresIn * 1000 };
    if (isPretend) {
      await join(next.domain, next.token, mode);
      return;
    }
    save(proofKey, next); // the visitor leaves this page to upload the file
    setStarted(next);
  };

  return (
    <>
      {state.offers.map((client) => (
        <section className="panel" key={String(client)}>
          <h2>Another wallet wants to add yours</h2>
          <p className="measure">
            Client number {client.toString()} offers to add this wallet. Then your payments count for that company, and
            its cashback goes to its main wallet. You can't undo this.
          </p>
          <Button
            work={work}
            second
            onPress={() =>
              void act(
                'Joining that company.',
                'a few seconds',
                () =>
                  send(wallet, 'accept', {
                    to: CUTIN,
                    data: encodeFunctionData({ abi: cutInAbi, functionName: 'acceptLink', args: [client] }),
                  }),
                'Your wallet now pays for that company.',
              )
            }
          >
            Accept
          </Button>
        </section>
      ))}
      <section className="panel">
        <p className="muted">Step 1 of 3</p>
        <h2>Which company are you?</h2>
        {started?.file ? (
          <>
            <p className="measure">
              To prove that <strong>{started.domain}</strong> is yours, put a text file on it. You can delete it as soon
              as you have joined. Until then, anyone who opens it can see that your company uses CutIn.
            </p>
            <dl className="facts">
              <dt>It must open at</dt>
              <dd>
                <pre>{started.file.url}</pre>
              </dd>
              <dt>It must contain exactly</dt>
              <dd>
                <pre>{started.file.content}</pre>
              </dd>
            </dl>
            <Button work={work} onPress={() => void join(started.domain, started.token, 'website')}>
              I added the file, join
            </Button>
            <button
              className="link"
              type="button"
              onClick={() => {
                save(proofKey, undefined);
                setStarted(undefined);
                setProblem('');
              }}
            >
              Use another company
            </button>
          </>
        ) : (
          <>
            <fieldset className="options">
              <legend className="hidden">Kind of company</legend>
              <label>
                <input
                  type="radio"
                  name="kind"
                  checked={isPretend}
                  onChange={() => {
                    setPretend(true);
                    setText(`harbor-studio-${String(1000 + Math.floor(Math.random() * 9000))}.example`);
                  }}
                />
                A pretend company
              </label>
              <label>
                <input
                  type="radio"
                  name="kind"
                  checked={!isPretend}
                  onChange={() => {
                    setPretend(false);
                    setText('');
                  }}
                />
                My real company
              </label>
            </fieldset>
            <div className="field">
              <label htmlFor="company-name">Its website</label>
              <input
                id="company-name"
                value={text}
                placeholder={isPretend ? 'my-company.example' : 'acme.com'}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                aria-describedby="company-note"
                onChange={(e) => {
                  setText(e.target.value);
                  setProblem('');
                }}
              />
              <p id="company-note" className="muted">
                {isPretend
                  ? 'Any name that ends in .example. To see somebody get paid, type exactly the name an introducer sealed.'
                  : 'You will put a small text file on this website. Our server sees this name. The blockchain does not show it, but anyone who opens the file can see that your company uses CutIn. Delete it after joining.'}
              </p>
            </div>
            <Button work={work} onPress={() => void start()}>
              {isPretend ? 'Join as this company' : 'Prove this company'}
            </Button>
          </>
        )}
        <Status work={work}>
          {problem ? (
            <div className="problem">
              <p>{problem}</p>
            </div>
          ) : (
            done && <p>{done}</p>
          )}
        </Status>
        <p className="muted measure">
          Join after the introducer sealed your name, not before. Each company can join once.
        </p>
      </section>
    </>
  );
}

const PLAIN = 'Type a plain amount, like 10000, 10,000 or 10,000.50.';

function Pay({ wallet, work, state, id, act, done, refresh }: StepProps & { id: bigint }) {
  const { address } = wallet;
  const [text, setText] = useState('10000');
  const [problem, setProblem] = useState('');
  const [isShort, setShort] = useState(false);
  const [shown, setShown] = useState<Partial<Record<Hex, bigint>>>({});
  const { run, say } = work;
  const due = load<Due>(dueKey(id));
  const isMain = state.main?.toLowerCase() === address.toLowerCase();
  const names = state.upTo - state.start;

  const typed = readAmount(text);
  const isPaying = !due && state.balance !== zeroHash;
  // The amount and the balance are prepared while the visitor reads, so that paying is quick.
  useEffect(() => {
    if (isPaying) openAhead(wallet, state.balance, TOKEN);
  }, [wallet, isPaying, state.balance]);
  const first = useRef(true);
  useEffect(() => {
    const units = readAmount(text);
    if (!isPaying || !units) return;
    const timer = setTimeout(
      () => {
        sealAhead(wallet, units, 'euint64');
      },
      first.current ? 0 : 1_000,
    );
    first.current = false;
    return () => {
      clearTimeout(timer);
    };
  }, [wallet, isPaying, text]);

  const show = async (handle: Hex, contract: Hex) => {
    const units = handle === zeroHash ? 0n : (shown[handle] ?? (await open(wallet, handle, contract)));
    setShown((s) => ({ ...s, [handle]: units }));
    return units;
  };
  const pressPay = async () => {
    setProblem('');
    const units = readAmount(text);
    if (!units) {
      setProblem(units === undefined ? PLAIN : 'Type an amount above zero.');
      return;
    }
    await act(
      'Checking your balance.',
      'about 10 seconds',
      async () => {
        // The contract cannot say that the balance is too low, because the amount is sealed. So the page checks first.
        const have = await show(state.balance, TOKEN);
        if (have < units) {
          setProblem(`You have ${usd(have)}, so you can't pay ${usd(units)}. Nothing was sent.`);
          setShort(true);
          return;
        }
        await allow(wallet, () => {
          say(
            wallet.kind === 'test'
              ? 'Allowing CutIn to move test dollars for one hour.'
              : `Confirm in ${wallet.name}: CutIn may move test dollars for one hour.`,
            'a few seconds',
          );
        });
        say('Sealing the amount in this browser.', 'about 10 seconds');
        const { handle, proof } = await seal(wallet, units, 'euint64');
        say(wallet.kind === 'test' ? 'Paying.' : `Now confirm the payment in ${wallet.name}.`, 'a few seconds');
        await send(
          wallet,
          'pay',
          {
            to: CUTIN,
            data: encodeFunctionData({ abi: cutInAbi, functionName: 'pay', args: [handle, proof] }),
          },
          String(id),
        );
        save(dueKey(id), {} satisfies Due);
      },
      '',
    );
  };
  const payEveryone = () =>
    void act(
      "Paying everyone's claims.",
      'a few seconds',
      async () => {
        // Always the whole list, winners and losers together, so this shows nothing about who won.
        const from = BigInt(due?.next ?? state.start);
        const claims: { call: { to: Hex; data: Hex }; next: bigint }[] = [];
        for (let at = from; at < state.checked; at += CLAIMS)
          claims.push({
            call: {
              to: CUTIN,
              data: encodeFunctionData({ abi: cutInAbi, functionName: 'claimBatch', args: [id, at, CLAIMS] }),
            },
            next: at + CLAIMS,
          });
        const cashback = {
          to: CUTIN,
          data: encodeFunctionData({ abi: cutInAbi, functionName: 'claimCashback', args: [id] }),
        };
        // A test wallet sends all at once. A browser wallet asks for each, so there they go one by one.
        const isSent =
          wallet.kind === 'test' &&
          (await sendTogether(wallet, 'all claims', [...claims.map((c) => c.call), cashback], String(id)));
        if (!isSent) {
          for (const { call, next } of claims) {
            await send(wallet, 'claims', call);
            save(dueKey(id), { next: String(next) } satisfies Due);
          }
          await send(wallet, 'cashback', cashback);
        }
        save(dueKey(id), undefined);
      },
      'Everyone on your list got a sealed amount. Your cashback is in your balance.',
    );

  const line = (label: string, handle: Hex, contract: Hex) => (
    <li>
      <span>{label}</span>
      {handle === zeroHash || shown[handle] !== undefined ? (
        <strong>{usd(shown[handle] ?? 0n)}</strong>
      ) : (
        <Button
          work={work}
          second
          onPress={() => void run('Opening the amount.', 'about 10 seconds', () => show(handle, contract))}
        >
          Open
        </Button>
      )}
    </li>
  );

  return (
    <>
      <section className="panel">
        <p className="muted">Step 3 of 3</p>
        {due ? (
          <>
            <h2>Paid. Now pay the people behind it</h2>
            <p className="measure">
              {names === 0n
                ? 'Nobody had sealed a name when you joined. This sends your cashback, if there is any.'
                : 'This sends a sealed amount to everyone on your list, and your cashback to you. Most amounts are zero, and nobody can see which.'}
            </p>
            <Button work={work} onPress={payEveryone}>
              Pay everyone's claims
            </Button>
          </>
        ) : state.balance === zeroHash ? (
          <>
            <h2>Get test dollars</h2>
            <p className="measure">You need test money to pay the firm. It has no real value.</p>
            <Button
              work={work}
              onPress={() => {
                let text: string | undefined;
                const isTest = wallet.kind === 'test';
                const what = isTest
                  ? 'Sending you test dollars, and letting CutIn move them for one hour.'
                  : 'Sending you test dollars.';
                void run(what, 'about 5 seconds', async () => {
                  // If the permission fails here, paying asks for it again.
                  const permission = isTest ? allow(wallet).catch(() => undefined) : undefined;
                  text = await askHelp('money', address);
                  await permission;
                }).then(() => {
                  setProblem(text ?? '');
                  refresh();
                });
              }}
            >
              Get {usd(BigInt(TEST_DOLLARS) * 1_000_000n)} in test dollars
            </Button>
          </>
        ) : (
          <>
            <h2>Pay the firm</h2>
            <div className="field">
              <label htmlFor="amount">Amount in test dollars</label>
              <input
                id="amount"
                inputMode="decimal"
                autoComplete="off"
                value={text}
                aria-describedby="amount-note"
                onChange={(e) => {
                  setText(e.target.value);
                  setProblem('');
                }}
              />
              <p>
                {typed ? (
                  <>
                    You will pay exactly <strong>{usd(typed)}</strong>.
                  </>
                ) : (
                  PLAIN
                )}
              </p>
              <p id="amount-note" className="muted">
                If somebody introduced you: {Number(state.feeBps) / 100}% goes to them and{' '}
                {Number(state.cashbackBps) / 100}% comes back to you. If not, the firm gets all of it.
              </p>
            </div>
            <Button work={work} onPress={() => void pressPay()}>
              Pay the firm
            </Button>
            {isShort && (
              <Button
                work={work}
                second
                onPress={() => {
                  let text: string | undefined;
                  void run('Sending you more test dollars.', 'about 5 seconds', async () => {
                    text = await askHelp('more', address);
                  }).then(() => {
                    setProblem(text ?? '');
                    if (!text) setShort(false);
                    refresh();
                  });
                }}
              >
                Get more test dollars
              </Button>
            )}
          </>
        )}
        <Status work={work}>
          {problem ? (
            <div className="problem">
              <p>{problem}</p>
            </div>
          ) : (
            done && <p>{done}</p>
          )}
        </Status>
        <p className="muted measure">Everyone can see that this wallet paid, and when. The amount stays sealed.</p>
      </section>

      <section className="panel" aria-labelledby="money-title">
        <h2 id="money-title">Your money</h2>
        <ul className="rows">
          {line('Test dollars in this wallet', state.balance, TOKEN)}
          {isMain && line('Cashback waiting', state.cashback, CUTIN)}
        </ul>
        {!isMain && state.main && (
          <p className="muted">
            Cashback goes to this company's main wallet, <Address of={state.main} />.
          </p>
        )}
        {!due && (
          <button
            className="link flat"
            type="button"
            aria-disabled={work.working !== undefined}
            onClick={() => {
              if (!work.working) payEveryone();
            }}
          >
            Pay everyone's claims again
          </button>
        )}
      </section>
      {isMain && <Links {...{ wallet, work, state, act }} />}
    </>
  );
}

function Links({ wallet, work, state, act }: Pick<StepProps, 'wallet' | 'work' | 'state' | 'act'>) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState('');
  const key = offeredKey(wallet.address);
  const call = (functionName: 'linkWallet' | 'cancelLink', other: Hex) =>
    send(wallet, 'link', { to: CUTIN, data: encodeFunctionData({ abi: cutInAbi, functionName, args: [other] }) });
  const offer = async () => {
    const other = text.trim();
    if (!isAddress(other) || other.toLowerCase() === wallet.address.toLowerCase()) {
      setProblem('Paste the address of another wallet. It starts with 0x and has 42 characters.');
      return;
    }
    setProblem('');
    save(key, [...new Set([...(load<Hex[]>(key) ?? []), other])]);
    if (await act('Making the offer.', 'a few seconds', () => call('linkWallet', other), 'Offer made.')) setText('');
  };
  return (
    <section className="panel">
      <h2>Pay from another wallet too</h2>
      <p className="measure">
        Add a second wallet of your company. That wallet has to accept on this page. Anyone can see that the two belong
        together.
      </p>
      <div className="field">
        <label htmlFor="other">Address of the other wallet</label>
        <input
          id="other"
          value={text}
          autoComplete="off"
          spellCheck={false}
          placeholder="0x…"
          aria-describedby="other-note"
          onChange={(e) => {
            setText(e.target.value);
            setProblem('');
          }}
        />
        <p id="other-note" className={problem ? 'problem' : 'muted'}>
          {problem || 'You can take the offer back until that wallet accepts it.'}
        </p>
      </div>
      <Button work={work} second onPress={() => void offer()}>
        Offer to add it
      </Button>
      {state.offered.length > 0 && (
        <ul className="rows">
          {state.offered.map((other) => (
            <li key={other}>
              <span>
                <Address of={other} /> <span className="muted">Waiting for it to accept</span>
              </span>
              <Button
                work={work}
                second
                onPress={() =>
                  void act('Taking the offer back.', 'a few seconds', () => call('cancelLink', other), 'Offer gone.')
                }
              >
                Take back
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
