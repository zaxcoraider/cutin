import { useEffect, useState } from 'react';
import { type Hex, encodeFunctionData, parseEventLogs, zeroHash } from 'viem';

import { type OwnName, ownNames } from '../../shared/own-names.js';
import { clientIn, clientLink } from '../../shared/links.js';
import { DomainError, companyId, isPretendCompany, normalizeDomain } from '../../shared/identity.js';
import { type At, type Done, cutIn, fresh, inGroups, problemOf, pub, send } from './app/chain.js';
import { CUTIN, TOKEN, cutInAbi, here, tokenAbi } from './app/config.js';
import { Move } from './app/move.js';
import { finishOthers } from './app/payouts.js';
import { PRIVATE } from './app/private.js';
import { load, save } from './app/store.js';
import { Address, Button, type Ready, Share, Status, WalletPage, textOf, bnb, day, usd } from './app/ui.js';
import { open, openAhead, seal, sealAhead } from './app/zama.js';
import { Bar } from './parts.js';

type Settings = { deposit: bigint; days: number; most: bigint; active: bigint };

const namesKey = (address: Hex) => here('names', address);
const namesOf = (address: Hex) => load<Record<string, string>>(namesKey(address)) ?? {};

/** The network knows the number of the introduction, this browser knows the name. This puts them together. */
function remember({ kind, note, receipt }: Done, address: Hex) {
  if (kind !== 'seal' || !note) return;
  const [event] = parseEventLogs({ abi: cutInAbi, logs: receipt.logs, eventName: 'Introduced' });
  save(namesKey(address), { ...namesOf(address), [String(event.args.introduction)]: note });
}

/** Sign-ups that clients sent a link about, newest first. They come after the # sign and are saved only here. */
const clientsKey = here('clients', '');
const clientsSeen = () => load<string[]>(clientsKey) ?? [];
function readLink() {
  const client = clientIn(location.hash);
  if (client === undefined) return;
  save(clientsKey, [...new Set([String(client), ...clientsSeen()])].slice(0, 20));
  history.replaceState(null, '', location.pathname);
}
readLink();

export const Introduce = () => (
  <WalletPage
    role="introducer"
    title="Seal a name before you share it"
    lead="Know a company that could hire this firm? Seal its name, and let the company confirm you. When it pays, you get your cut."
    onResumed={(done, wallet) => {
      remember(done, wallet.address);
    }}
  >
    {(ready) => <Introducer key={ready.wallet.address} {...ready} />}
  </WalletPage>
);

const PROBLEM = {
  INVALID_DOMAIN: 'That is not a website name. Type something like acme.com.',
  FREE_EMAIL_PROVIDER: 'Anyone can have an address there, so it does not stand for one company. Use its own website.',
};
function read(text: string): { domain?: string; problem?: string } {
  if (!text.trim()) return {};
  try {
    return { domain: normalizeDomain(text) };
  } catch (error) {
    return { problem: error instanceof DomainError ? PROBLEM[error.code] : PROBLEM.INVALID_DOMAIN };
  }
}

type Found = { state: 'none' | 'early' | 'comparing' } | { state: 'sealed'; handles: { id: bigint; handle: Hex }[] };
/** Did this client name me? The answer is sealed, and only this introducer's wallet can open it. */
function Confirmation({
  wallet,
  work,
  version,
  mine,
  client,
}: Pick<Ready, 'wallet' | 'work' | 'version'> & { mine: OwnName[]; client: bigint }) {
  const { address } = wallet;
  const key = here('confirmed', `${address}:${String(client)}`);
  const [found, setFound] = useState<Found>();
  /** The number of the name that was confirmed, or "no". */
  const [answer, setAnswer] = useState(() => load<string>(key));
  const { setProblem } = work;
  useEffect(() => {
    let old = false;
    fresh(async (at): Promise<Found> => {
      const count = await pub.readContract({ ...cutIn, functionName: 'clientCount', ...at });
      if (client >= count) return { state: 'none' };
      const [, , start, upTo, checked] = await pub.readContract({
        ...cutIn,
        functionName: 'clientInfo',
        args: [client],
        ...at,
      });
      const ids = mine.map((m) => m.id).filter((id) => id >= start && id < upTo);
      if (ids.length === 0) return { state: 'early' };
      if (checked < upTo) return { state: 'comparing' };
      const handles = await inGroups(ids, async (id) => ({
        id,
        handle: await pub.readContract({ ...cutIn, functionName: 'confirmedOf', args: [client, id], ...at }),
      }));
      return { state: 'sealed', handles };
    }).then(
      (f) => {
        if (!old) setFound(f);
      },
      (error: unknown) => {
        if (!old) setProblem(problemOf(error));
      },
    );
    return () => {
      old = true;
    };
  }, [client, mine, version, setProblem]);

  const look = (handles: { id: bigint; handle: Hex }[]) =>
    void work.run('Opening your answer.', 'about 20 seconds', async () => {
      let yes: bigint | undefined;
      // One after the other: a browser wallet may ask for permission the first time.
      for (const { id, handle } of handles) if ((await open(wallet, handle, CUTIN)) === 1n) yes ??= id;
      const text = yes === undefined ? 'no' : String(yes);
      save(key, text);
      setAnswer(text);
    });
  const number = `Client number ${String(client)}`;
  if (answer !== undefined && answer !== 'no')
    return (
      <div className="answer">
        <h3>Your client confirmed you</h3>
        <p className="measure">
          <strong>{namesOf(address)[answer] ?? `Your sealed name number ${answer}`}</strong> named you. You can tell the
          firm now. Your cut applies to payments made through CutIn.
        </p>
      </div>
    );
  return (
    <div className="answer">
      <h3>{number}</h3>
      {answer === 'no' && (
        <p className="problem">
          This client joined but did not confirm you. Either it named somebody else or nobody, or it is a company you
          did not seal. You will not get a cut from it, so don't count on it. Ask your client.
        </p>
      )}
      {answer === undefined && (
        <>
          {!found && <p>Reading the network.</p>}
          {found?.state === 'none' && <p>There is no such client yet. Check the link, or try again in a minute.</p>}
          {found?.state === 'early' && (
            <p className="problem">
              None of your sealed names counted when this client joined. You get no cut from it. A name has to be sealed
              before the company joins.
            </p>
          )}
          {found?.state === 'comparing' && (
            <p>It joined. The names are still being compared. Check again in a minute.</p>
          )}
          {found?.state === 'sealed' && (
            <>
              <p>It joined. The answer is sealed, and only you can open it. Don't tell the firm yet.</p>
              <Button
                work={work}
                second
                onPress={() => {
                  look(found.handles);
                }}
              >
                Did they confirm me?
              </Button>
            </>
          )}
        </>
      )}
    </div>
  );
}

function Introducer({ wallet, work, version, refresh }: Ready) {
  const { address } = wallet;
  const [text, setText] = useState('');
  const [settings, setSettings] = useState<Settings>();
  const [mine, setMine] = useState<OwnName[]>();
  const [balance, setBalance] = useState<{ handle: Hex; units?: bigint }>();
  const [done, setDone] = useState('');
  const [movedTo, setMovedTo] = useState<Hex>();
  const [check, setCheck] = useState<{ isBusy: boolean; isBad?: boolean; text: string }>();
  // Progress and problems are shown next to the button that was pressed.
  const [place, setPlace] = useState<'seal' | 'names' | 'cut'>('seal');
  const { run, say, setProblem } = work;
  const status = (at: typeof place) => place === at && <Status work={work}>{done && <p>{done}</p>}</Status>;
  const names = namesOf(address);
  const { domain, problem } = read(text);
  const isRepeat =
    domain !== undefined &&
    (mine ?? []).some((m) => names[String(m.id)] === domain && Number(m.expiresAt) * 1000 > Date.now());

  const canSeal = settings !== undefined && settings.active < settings.most && !isRepeat;
  // Encrypts once the visitor stops typing, so that pressing the button is quick. Nothing is sent to the blockchain yet.
  useEffect(() => {
    if (!domain || !canSeal) return;
    const timer = setTimeout(() => {
      sealAhead(wallet, companyId(domain), 'euint128');
    }, 1_000);
    return () => {
      clearTimeout(timer);
    };
  }, [wallet, domain, canSeal]);
  const sealedCut = balance?.handle;
  useEffect(() => {
    if (sealedCut && sealedCut !== zeroHash) openAhead(wallet, sealedCut, TOKEN);
  }, [wallet, sealedCut]);

  useEffect(() => {
    let old = false;
    const load = async (at: At) => {
      const [deposit, lifetime, most, active, count, handle] = await Promise.all([
        pub.readContract({ ...cutIn, functionName: 'depositAmount', ...at }),
        pub.readContract({ ...cutIn, functionName: 'introductionLifetime', ...at }),
        pub.readContract({ ...cutIn, functionName: 'maxActivePerWallet', ...at }),
        pub.readContract({ ...cutIn, functionName: 'activeIntroductions', args: [address], ...at }),
        pub.readContract({ ...cutIn, functionName: 'introductionCount', ...at }),
        pub.readContract({
          address: TOKEN,
          abi: tokenAbi,
          functionName: 'confidentialBalanceOf',
          args: [address],
          ...at,
        }),
      ]);
      const all = await ownNames(
        (ids) =>
          inGroups(ids, (id) => pub.readContract({ ...cutIn, functionName: 'introductionInfo', args: [id], ...at })),
        address,
        count,
        active,
        Object.keys(namesOf(address)).map(BigInt),
      );
      if (old) return;
      setSettings({ deposit, days: Math.round(Number(lifetime) / 86_400), most, active });
      setMine(all);
      setBalance((b) => (b?.handle === handle ? b : { handle }));
    };
    fresh(load).catch((error: unknown) => {
      if (!old) setProblem(problemOf(error));
    });
    return () => {
      old = true;
    };
  }, [address, version, setProblem]);

  const pressSeal = async () => {
    if (!domain || !settings) return;
    setPlace('seal');
    setDone('');
    const ok = await run('Sealing the name in this browser.', 'about 10 seconds the first time', async () => {
      const { handle, proof } = await seal(wallet, companyId(domain), 'euint128');
      say(
        wallet.kind === 'test' ? 'Saving the sealed name.' : `Sealed. Now confirm in ${wallet.name}.`,
        'a few seconds',
      );
      const data = encodeFunctionData({ abi: cutInAbi, functionName: 'introduce', args: [handle, proof] });
      remember(await send(wallet, 'seal', { to: CUTIN, data, value: settings.deposit }, domain), address);
    });
    if (ok) {
      setText('');
      setDone(`${domain} is sealed. Now send the company your link below. Don't tell the firm yet.`);
    }
    refresh();
  };
  const refund = async (id: bigint) => {
    setPlace('names');
    setDone('');
    const ok = await run('Getting your deposit back.', 'a few seconds', () =>
      send(wallet, 'refund', {
        to: CUTIN,
        data: encodeFunctionData({ abi: cutInAbi, functionName: 'refundDeposit', args: [id] }),
      }),
    );
    if (ok) setDone('Your deposit is back in your wallet.');
    refresh();
  };
  /** Always says what it found. Pressing again while it works does nothing, because that would only start it over. */
  const checkPayments = async () => {
    if (check?.isBusy) return;
    setCheck({ isBusy: true, text: PRIVATE ? 'Checking through Nym. This can take up to a minute.' : 'Checking.' });
    const read = () =>
      fresh((at) =>
        pub.readContract({
          address: TOKEN,
          abi: tokenAbi,
          functionName: 'confidentialBalanceOf',
          args: [address],
          ...at,
        }),
      );
    try {
      let handle = await read();
      if (handle === balance?.handle && (handle === zeroHash || balance.units !== undefined)) {
        await finishOthers(); // everybody's, in order, in case a payout got stuck
        handle = await read();
      }
      const isOpen = handle === balance?.handle && balance.units !== undefined;
      setBalance((b) => (b?.handle === handle ? b : { handle }));
      setCheck({
        isBusy: false,
        text:
          handle === zeroHash
            ? 'Checked. Nothing was sent to this wallet yet.'
            : isOpen
              ? 'Checked. Nothing new since you opened your balance.'
              : 'Checked. A sealed amount is here. Press "Open my balance" to see it.',
      });
    } catch (error) {
      setCheck({ isBusy: false, isBad: true, text: textOf(problemOf(error)) });
    }
    refresh();
  };
  const openBalance = async () => {
    if (!balance) return;
    setPlace('cut');
    setCheck(undefined);
    setDone('');
    await run('Opening your balance.', 'about 30 seconds', async () => {
      const units = await open(wallet, balance.handle, TOKEN);
      setBalance({ handle: balance.handle, units });
    });
  };
  const isFull = settings !== undefined && settings.active >= settings.most;

  return (
    <>
      <section className="panel" aria-labelledby="seal-title">
        <h2 id="seal-title">Who do you know?</h2>
        <div className="field">
          <label htmlFor="domain">The company's website or work email</label>
          <input
            id="domain"
            value={text}
            placeholder="acme.com"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-describedby="domain-note"
            aria-invalid={problem !== undefined}
            onChange={(e) => {
              setText(e.target.value);
              setDone('');
            }}
          />
          <p id="domain-note" className={problem ? 'problem' : 'muted'}>
            {problem ??
              (domain
                ? `Will be sealed as ${domain}${isPretendCompany(domain) ? ', a pretend company' : ''}.`
                : 'The client must join with exactly this website. For a pretend company, use a name that ends in .example.')}
          </p>
        </div>
        {isRepeat && <p className="problem">You already sealed this name. Sealing it again does not help you.</p>}
        {isFull && (
          <p className="problem">
            This wallet has {settings.active.toString()} sealed names, the most it can have. Take back the deposit of an
            expired one first.
          </p>
        )}
        <button
          type="button"
          className="button"
          aria-disabled={!domain || !settings || isFull || work.working !== undefined}
          onClick={() => {
            if (domain && settings && !isFull && !work.working) void pressSeal();
          }}
        >
          Seal this name
        </button>
        {settings && (
          <p className="muted">
            Deposit: {bnb(settings.deposit)} test BNB. You get it back after {settings.days} days, whether you win or
            not.
          </p>
        )}
        {status('seal')}
        <p className="muted measure">
          The name is encrypted in this browser. It never reaches our server or the blockchain in readable form.
        </p>
      </section>

      {mine?.some((m) => !m.refunded) && (
        <section className="panel" aria-labelledby="confirm-title">
          <h2 id="confirm-title">Get confirmed by your client</h2>
          {clientsSeen().length === 0 && (
            <p>
              <strong>Waiting for your client. Don't tell the firm yet.</strong>
            </p>
          )}
          <p className="measure">
            Send this link to the company, privately. It has to name you when it joins, so that nobody who just guessed
            the name can take your cut. Your wallet address is after the # sign, so our server never gets it.
          </p>
          <Share link={clientLink(location.origin, address)}>Copy link for my client</Share>
          <p className="muted measure">After joining, your client gets a link for you. Open it on this device.</p>
          {clientsSeen().map((id) => (
            <Confirmation key={id} {...{ wallet, work, version, mine }} client={BigInt(id)} />
          ))}
        </section>
      )}

      <section className="panel" aria-labelledby="mine-title">
        <h2 id="mine-title">Your sealed names</h2>
        {mine === undefined && <p>Reading the network.</p>}
        {mine?.length === 0 && <p>None yet. Seal your first name above.</p>}
        {mine && mine.length > 0 && (
          <>
            <ul className="rows">
              {mine.map((m) => {
                const isOver = Number(m.expiresAt) * 1000 < Date.now();
                const name = names[String(m.id)];
                return (
                  <li key={String(m.id)}>
                    <span>
                      {name ? <strong>{name}</strong> : <Bar />}
                      <span className="muted">
                        {!name && 'Name not saved on this device. '}
                        Number {m.id.toString()}. {isOver ? 'Expired' : 'Counts until'} {day(m.expiresAt)}.
                      </span>
                    </span>
                    {m.refunded ? (
                      <span className="muted">Deposit is back</span>
                    ) : isOver ? (
                      <Button work={work} second onPress={() => void refund(m.id)}>
                        Get deposit back
                      </Button>
                    ) : (
                      <span>Sealed</span>
                    )}
                  </li>
                );
              })}
            </ul>
            {status('names')}
            <p className="muted">Names are saved only on this device. Nobody can look them up for you, not even us.</p>
          </>
        )}
      </section>

      <section className="panel" aria-labelledby="earned-title">
        <h2 id="earned-title">Your cut</h2>
        <p className="measure">
          When a client pays, everyone on its list gets a sealed amount. Only you can open yours.
        </p>
        {movedTo && (
          <p role="status">
            Everything was sent to <Address of={movedTo} />. To see it, {PRIVATE && 'turn off private mode and '}
            connect that wallet on this page.
          </p>
        )}
        {balance?.handle === zeroHash && <p>Nothing was sent to this wallet yet.</p>}
        {balance && balance.handle !== zeroHash && (
          <>
            {balance.units === undefined ? (
              <Button work={work} second onPress={() => void openBalance()}>
                Open my balance
              </Button>
            ) : (
              <p className="amount">{usd(balance.units)}</p>
            )}
            <p className="muted measure">
              This is all the private test dollars in this wallet. A sealed amount can also be zero, so the public can't
              tell who won.
            </p>
            {wallet.kind === 'test' && balance.units !== undefined && balance.units > 0n && (
              <Move
                {...{ wallet, refresh }}
                work={{
                  ...work,
                  run: (...how) => {
                    setPlace('cut');
                    setCheck(undefined);
                    setDone('');
                    return run(...how);
                  },
                }}
                handle={balance.handle}
                onMoved={setMovedTo}
              />
            )}
          </>
        )}
        {status('cut')}
        {check && (
          <p role="status" className={check.isBad ? 'problem' : undefined}>
            {check.text}
          </p>
        )}
        <button
          className="link flat"
          type="button"
          aria-disabled={check?.isBusy}
          onClick={() => {
            void checkPayments();
          }}
        >
          Check for new payments
        </button>
      </section>
    </>
  );
}
