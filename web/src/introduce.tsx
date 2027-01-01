import { useEffect, useState } from 'react';
import { type Hex, encodeFunctionData, parseEventLogs, zeroHash } from 'viem';

import { DomainError, companyId, isPretendCompany, normalizeDomain } from '../../shared/identity.js';
import { type At, type Done, cutIn, fresh, inGroups, newest, problemOf, pub, send } from './app/chain.js';
import { CUTIN, TOKEN, cutInAbi, tokenAbi } from './app/config.js';
import { load, save } from './app/store.js';
import { Button, type Ready, Status, WalletPage, bnb, day, usd } from './app/ui.js';
import { open, openAhead, seal, sealAhead } from './app/zama.js';
import { Bar } from './parts.js';

type Mine = { id: bigint; expiresAt: bigint; refunded: boolean };
type Settings = { deposit: bigint; days: number; most: bigint; active: bigint };

const namesKey = (address: Hex) => `names:${address.toLowerCase()}`;
const namesOf = (address: Hex) => load<Record<string, string>>(namesKey(address)) ?? {};

/** The network knows the number of the introduction, this browser knows the name. This puts them together. */
function remember({ kind, note, receipt }: Done, address: Hex) {
  if (kind !== 'seal' || !note) return;
  const [event] = parseEventLogs({ abi: cutInAbi, logs: receipt.logs, eventName: 'Introduced' });
  save(namesKey(address), { ...namesOf(address), [String(event.args.introduction)]: note });
}

export const Introduce = () => (
  <WalletPage
    role="introducer"
    title="Seal a name before you share it"
    lead="Know a company that could hire this firm? Seal its name first. If it becomes a client and pays, you get your cut."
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

function Introducer({ wallet, work, version, refresh }: Ready) {
  const { address } = wallet;
  const [text, setText] = useState('');
  const [settings, setSettings] = useState<Settings>();
  const [mine, setMine] = useState<Mine[]>();
  const [balance, setBalance] = useState<{ handle: Hex; units?: bigint }>();
  const [done, setDone] = useState('');
  const { run, say, setProblem } = work;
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
      const all = await inGroups(newest(count), async (id) => ({
        id,
        info: await pub.readContract({ ...cutIn, functionName: 'introductionInfo', args: [id], ...at }),
      }));
      if (old) return;
      setSettings({ deposit, days: Math.round(Number(lifetime) / 86_400), most, active });
      setMine(
        all
          .filter(({ info }) => info[0].toLowerCase() === address.toLowerCase())
          .map(({ id, info }) => ({ id, expiresAt: info[1], refunded: info[2] })),
      );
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
      setDone(`${domain} is sealed. Now you can tell the firm.`);
    }
    refresh();
  };
  const refund = async (id: bigint) => {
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
  const openBalance = async () => {
    if (!balance) return;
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
        <Status work={work}>{done && <p>{done}</p>}</Status>
        <p className="muted measure">
          The name is encrypted in this browser. It never reaches our server or the blockchain in readable form.
        </p>
      </section>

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
            <p className="muted">Names are saved only on this device. Nobody can look them up for you, not even us.</p>
          </>
        )}
      </section>

      <section className="panel" aria-labelledby="earned-title">
        <h2 id="earned-title">Your cut</h2>
        <p className="measure">
          When a client pays, everyone on its list gets a sealed amount. Only you can open yours.
        </p>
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
          </>
        )}
        <button
          className="link flat"
          type="button"
          onClick={() => {
            refresh();
          }}
        >
          Check for new payments
        </button>
      </section>
    </>
  );
}
