import { useCallback, useEffect, useRef, useState } from 'react';
import { type Hex, encodeFunctionData, isAddress, zeroAddress, zeroHash } from 'viem';

import { readAmount } from '../../shared/amount.js';
import { TEST_DOLLARS } from '../../shared/help.js';
import { DomainError, normalizeDomain } from '../../shared/identity.js';
import { clientLink, introducerIn, introducerLink } from '../../shared/links.js';
import { type At, clientOf, cutIn, fresh, inGroups, newest, problemOf, pub, send } from './app/chain.js';
import { CUTIN, TOKEN, cutInAbi, here, tokenAbi } from './app/config.js';
import { finishAfter, useFinish } from './app/payouts.js';
import { load, save } from './app/store.js';
import type { Wallet } from './app/wallet.js';
import { Address, Button, READING, type Ready, Share, Status, WalletPage, askHelp, usd } from './app/ui.js';
import { open, openAhead, seal, sealAhead } from './app/zama.js';

const CHECKS = 25n; // the most the contract compares in one transaction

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
  /** Payout steps that are left after the last payment. */
  left: bigint;
  cashback: Hex;
  balance: Hex;
  feeBps: bigint;
  cashbackBps: bigint;
  offers: bigint[];
  /** Offers this wallet made that nobody accepted yet. */
  offered: Hex[];
};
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
    return { ...base, offers, start: 0n, upTo: 0n, checked: 0n, left: 0n, cashback: zeroHash };
  }
  const [[main, , start, upTo, checked], [, left], cashback, stillOffered] = await Promise.all([
    pub.readContract({ ...cutIn, functionName: 'clientInfo', args: [id], ...at }),
    pub.readContract({ ...cutIn, functionName: 'payoutOf', args: [id], ...at }),
    pub.readContract({ ...cutIn, functionName: 'unpaidCashbackOf', args: [id], ...at }),
    Promise.all(
      (load<Hex[]>(offeredKey(address)) ?? []).map(async (wallet) =>
        (await pub.readContract({ ...cutIn, functionName: 'linkOffered', args: [wallet, id], ...at })) ? [wallet] : [],
      ),
    ),
  ]);
  return { ...base, id, main, start, upTo, checked, left, cashback, offered: stillOffered.flat() };
}

/** Who sent the visitor here. Only this browser ever sees it: it comes after the # sign and is saved here. */
const fromKey = here('from', '');
let isDamaged = false;
function readLink() {
  const found = introducerIn(location.hash);
  if (found === undefined) return;
  if (found) save(fromKey, found);
  isDamaged = found === null;
  history.replaceState(null, '', location.pathname); // so that it is not copied or shown by accident
}
readLink();
const cameFrom = load<Hex>(fromKey);

export const Client = () => (
  <WalletPage
    role="client"
    title="Pay in private, get cashback"
    lead="Prove which company you are, pay the firm through CutIn, and get 1% back if somebody introduced you."
    link={cameFrom && clientLink(location.origin, cameFrom)}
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
    async (text: string, usual: string, work: () => Promise<unknown>, after: string | (() => string)) => {
      setDone('');
      const ok = await run(text, usual, work);
      if (ok) setDone(typeof after === 'string' ? after : after());
      refresh();
      return ok;
    },
    [run, refresh],
  );

  if (!state)
    return (
      <section className="panel">
        <Status work={work}>
          <p>{READING}</p>
        </Status>
        <button className="link flat" type="button" onClick={refresh}>
          Read again
        </button>
      </section>
    );
  const { id } = state;
  if (id === undefined) return <Join {...ready} state={state} act={act} done={done} />;
  return <Joined {...ready} id={id} state={state} act={act} done={done} />;
}

/** After joining. Our server compares the names and pays everyone; the visitor's own wallet is the backup. */
function Joined(props: StepProps & { id: bigint }) {
  const { wallet, work, state, act, id, refresh } = props;
  const isComparing = state.checked < state.upTo;
  const isPaying = !isComparing && state.left > 0n;
  const needsHelp = useFinish(id, isComparing || isPaying, refresh);
  const isMain = state.main?.toLowerCase() === wallet.address.toLowerCase();
  const names = Number(state.upTo - state.start);
  const call = (kind: string, data: Hex) => send(wallet, kind, { to: CUTIN, data });
  const compare = async () => {
    for (let at = state.checked; at < state.upTo; at += CHECKS)
      await call('check', encodeFunctionData({ abi: cutInAbi, functionName: 'check', args: [id, CHECKS] }));
  };
  // Always the whole list in the contract's own order, so this shows nothing about who won.
  const payEveryone = async () => {
    const left = () => fresh((at) => pub.readContract({ ...cutIn, functionName: 'payoutOf', args: [id], ...at }));
    while ((await left())[1] > 0n)
      await call('claims', encodeFunctionData({ abi: cutInAbi, functionName: 'payOut', args: [id] }));
  };
  return (
    <>
      <DeleteFile address={wallet.address} />
      {isComparing || isPaying ? (
        <section className="panel">
          <p className="muted">{isComparing ? 'Step 2 of 3' : 'Step 3 of 3'}</p>
          <h2>{isComparing ? 'You joined. We compare the names' : 'Paid. We pay everyone on your list'}</h2>
          <p className="measure">
            {isComparing
              ? `The contract compares your company, and who introduced you, with ${String(names)} sealed ${names === 1 ? 'name' : 'names'}. It opens none of them, and our server can't see the result.`
              : names === 0
                ? 'Nobody had sealed a name when you joined. This sends your cashback, if there is any.'
                : 'Everyone gets a sealed amount, and your cashback comes to you. Most amounts are zero, and nobody can see which.'}
          </p>
          {!needsHelp && <p>This usually takes about 10 seconds. You can close this page: our server finishes it.</p>}
          {needsHelp && (
            <>
              <p className="measure">
                Our server is slow or busy. You can wait, or do it from your own wallet. It does the same for everyone.
              </p>
              <Button
                work={work}
                onPress={() =>
                  void (isComparing
                    ? act('Comparing the sealed names.', 'a few seconds', compare, 'All names are compared.')
                    : act(
                        'Paying everyone on the list.',
                        'a few seconds',
                        payEveryone,
                        'Everyone on your list was paid.',
                      ))
                }
              >
                {isComparing ? 'Compare the names myself' : 'Pay everyone myself'}
              </Button>
            </>
          )}
          <Status work={work} />
        </section>
      ) : (
        <Pay {...props} />
      )}
      {isMain && !isComparing && (
        <section className="panel" aria-labelledby="tell-title">
          <h2 id="tell-title">Did somebody introduce you?</h2>
          <p className="measure">
            Send them this link. On their own device they can open whether you named them, and then they know that it is
            safe to tell the firm.
          </p>
          <Share link={introducerLink(location.origin, id)}>Copy link for my introducer</Share>
        </section>
      )}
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

type Act = (
  text: string,
  usual: string,
  work: () => Promise<unknown>,
  after: string | (() => string),
) => Promise<boolean>;
type StepProps = Ready & { state: State; act: Act; done: string };

type Started = { domain: string; token: string; until: number; file: { url: string; content: string } | null };
type Confirmed = { encryptedId: Hex; proof: Hex; companyTag: Hex; expiry: number; signature: Hex };
const IDENTITY: Record<string, string> = {
  INVALID_DOMAIN: 'That is not a website name. Type something like acme.com.',
  FREE_EMAIL_PROVIDER: 'Anyone can have an address there. Use the company’s own website.',
  NOT_A_PRETEND_COMPANY:
    'This is a real website name. If it is yours, choose "My real company" above. To only try CutIn, type a name that ends in .example.',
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
  const who = useIntroducer(address, () => {
    setProblem('');
  });
  const mode = isPretend ? 'pretend' : 'website';

  const join = async (domain: string, token: string, mode: string) => {
    setProblem('');
    const { wallet: introducer, problem: unclear } = who.read();
    if (!introducer) {
      setProblem(unclear);
      return;
    }
    await act(
      'Proving the company and sealing both names.',
      'about 20 seconds',
      async () => {
        // Who introduced them is sealed in this browser, also when it is nobody. Our server gets nothing about it.
        const named = seal(wallet, BigInt(introducer), 'eaddress');
        named.catch(() => undefined);
        const answer = await askIdentity<Confirmed>('confirm', { domain, wallet: address, token, mode });
        if (hasError(answer)) {
          setProblem(answer.error);
          return;
        }
        const { encryptedId, proof, companyTag, expiry, signature } = answer;
        const { handle, proof: namedProof } = await named;
        await send(
          wallet,
          'join',
          {
            to: CUTIN,
            data: encodeFunctionData({
              abi: cutInAbi,
              functionName: 'join',
              args: [encryptedId, proof, handle, namedProof, companyTag, BigInt(expiry), signature],
            }),
          },
          undefined,
          (hash) => {
            finishAfter(hash);
          },
        );
        save(fromKey, undefined);
        if (started?.file) save(fileKey(address), started.file.url);
        save(proofKey, undefined);
      },
      '',
    );
  };
  const start = async () => {
    setProblem('');
    if (isPretend && !who.read().wallet) {
      setProblem(who.read().problem);
      return;
    }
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
            {who.question}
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
            {isPretend && who.question}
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

type Choice = 'link' | 'other' | 'nobody';
/** "Who introduced you?" It is asked before joining, because it can't be changed later. */
function useIntroducer(own: Hex, changed: () => void) {
  const [link] = useState(() => load<Hex>(fromKey));
  const [choice, setChoice] = useState<Choice | undefined>(link ? 'link' : undefined);
  const [other, setOther] = useState('');
  const [isSure, setSure] = useState(false);
  const read = (): { wallet?: Hex; problem: string } => {
    if (!choice) return { problem: 'Choose who introduced you first. You can\u2019t change it later.' };
    if (choice === 'nobody')
      return isSure ? { wallet: zeroAddress, problem: '' } : { problem: 'Tick the box under "Nobody" first.' };
    const wallet = choice === 'link' ? link : other.trim();
    if (!wallet || !isAddress(wallet) || BigInt(wallet) === 0n)
      return { problem: 'Paste the wallet address of the person who introduced you. It starts with 0x.' };
    if (wallet.toLowerCase() === own.toLowerCase())
      return { problem: 'That is your own wallet. Name the person who introduced you, or choose "Nobody".' };
    return { wallet, problem: '' };
  };
  const option = (value: Choice, text: string) => (
    <label>
      <input
        type="radio"
        name="introducer"
        checked={choice === value}
        onChange={() => {
          setChoice(value);
          setSure(false);
          changed();
        }}
      />
      {text}
    </label>
  );
  const question = (
    <fieldset className="choose">
      <legend>Who introduced you?</legend>
      {isDamaged && !link && (
        <p className="problem">The link you opened is damaged. Ask the person who introduced you to send it again.</p>
      )}
      <div className="options">
        {link && option('link', 'Who sent me the link')}
        {option('other', link ? 'Somebody else' : 'I have their wallet')}
        {option('nobody', 'Nobody')}
      </div>
      {choice === 'link' && link && (
        <>
          <pre>{link}</pre>
          <p className="muted measure">Ask them if this is their wallet. Somebody else could have sent you a link.</p>
        </>
      )}
      {choice === 'other' && (
        <div className="field">
          <label htmlFor="introducer">Their wallet address</label>
          <input
            id="introducer"
            value={other}
            placeholder="0x…"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => {
              setOther(e.target.value);
              changed();
            }}
          />
        </div>
      )}
      {choice === 'nobody' && (
        <label className="sure">
          <input
            type="checkbox"
            checked={isSure}
            onChange={(e) => {
              setSure(e.target.checked);
              changed();
            }}
          />
          Nobody introduced me. I know that I can't change this later.
        </label>
      )}
      <p className="muted measure">
        Your answer is sealed in this browser. Our server and the firm never see it, and joining looks the same whatever
        you choose.
      </p>
    </fieldset>
  );
  return { read, question };
}

const PLAIN = 'Type a plain amount, like 10000, 10,000 or 10,000.50.';

function Pay({ wallet, work, state, id, act, done, refresh }: StepProps & { id: bigint }) {
  const { address } = wallet;
  const [text, setText] = useState('10000');
  const [problem, setProblem] = useState('');
  const [isShort, setShort] = useState(false);
  const [shown, setShown] = useState<Partial<Record<Hex, bigint>>>({});
  const { run, say } = work;
  const isMain = state.main?.toLowerCase() === address.toLowerCase();

  const typed = readAmount(text);
  const isPaying = state.balance !== zeroHash;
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
    let paid = '';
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
          undefined,
          (hash) => {
            finishAfter(hash, id);
          },
        );
        paid = `You paid ${usd(units)}. Everyone on your list gets a sealed amount.`;
      },
      // Our server can be done before the page looks again. Without this, nothing would show that it worked.
      () => paid,
    );
  };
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
        {state.balance === zeroHash ? (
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
