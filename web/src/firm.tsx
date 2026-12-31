import { useEffect, useState } from 'react';
import { type Hex, encodeFunctionData, zeroHash } from 'viem';

import { MAX_LISTED, type At, cutIn, fresh, inGroups, newest, problemOf, pub, send } from './app/chain.js';
import { CUTIN, TOKEN, cutInAbi, explorer, tokenAbi } from './app/config.js';
import { Address, Button, type Ready, Status, WalletPage, bnb, day, usd } from './app/ui.js';
import { open } from './app/zama.js';

type Settings = { firm: Hex; fee: bigint; cashback: bigint; deposit: bigint; days: number };
type Row = { key: string; at: bigint; what: string; wallet: Hex };

function usePublic() {
  const [settings, setSettings] = useState<Settings>();
  const [rows, setRows] = useState<Row[]>();
  const [problem, setProblem] = useState(false);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let old = false;
    const load = async (at: At) => {
      const [firm, fee, cashback, deposit, lifetime, sealed, clients] = await Promise.all([
        pub.readContract({ ...cutIn, functionName: 'firm', ...at }),
        pub.readContract({ ...cutIn, functionName: 'feeBps', ...at }),
        pub.readContract({ ...cutIn, functionName: 'cashbackBps', ...at }),
        pub.readContract({ ...cutIn, functionName: 'depositAmount', ...at }),
        pub.readContract({ ...cutIn, functionName: 'introductionLifetime', ...at }),
        pub.readContract({ ...cutIn, functionName: 'introductionCount', ...at }),
        pub.readContract({ ...cutIn, functionName: 'clientCount', ...at }),
      ]);
      if (old) return;
      setSettings({ firm, fee, cashback, deposit, days: Math.round(Number(lifetime) / 86_400) });
      const [a, b] = await Promise.all([
        inGroups(newest(sealed), async (id): Promise<Row> => {
          const [wallet, expiresAt] = await pub.readContract({
            ...cutIn,
            functionName: 'introductionInfo',
            args: [id],
            ...at,
          });
          return { key: `i${String(id)}`, at: expiresAt - lifetime, what: 'Sealed a name', wallet };
        }),
        inGroups(newest(clients), async (id): Promise<Row> => {
          const [wallet, joinedAt] = await pub.readContract({
            ...cutIn,
            functionName: 'clientInfo',
            args: [id],
            ...at,
          });
          return { key: `c${String(id)}`, at: joinedAt, what: 'Joined as a client', wallet };
        }),
      ]);
      setRows([...a, ...b].sort((x, y) => Number(y.at - x.at)).slice(0, MAX_LISTED));
      setProblem(false);
    };
    fresh(load).catch(() => {
      if (!old) setProblem(true);
    });
    return () => {
      old = true;
    };
  }, [version]);
  return {
    settings,
    rows,
    problem,
    again: () => {
      setVersion((v) => v + 1);
    },
  };
}

export function Firm() {
  const { settings, rows, problem, again } = usePublic();
  return (
    <WalletPage
      role="firm"
      title="What the firm sees"
      lead="The firm knows what it is owed. It can't see who introduced a client, because then it could cut them out."
      before={
        <>
          {problem && (
            <section className="panel">
              <div className="problem">
                <p>The test network isn't answering. Nothing is lost.</p>
                <button className="link flat" type="button" onClick={again}>
                  Read again
                </button>
              </div>
            </section>
          )}
          <section className="panel" aria-labelledby="public-title">
            <h2 id="public-title">What everyone can see</h2>
            {settings ? (
              <dl className="facts two">
                <dt>Introducer's cut</dt>
                <dd>{Number(settings.fee) / 100}% of each payment</dd>
                <dt>Client's cashback</dt>
                <dd>{Number(settings.cashback) / 100}% of each payment</dd>
                <dt>A sealed name counts for</dt>
                <dd>{settings.days} days</dd>
                <dt>Deposit per name</dt>
                <dd>{bnb(settings.deposit)} test BNB</dd>
                <dt>The firm's wallet</dt>
                <dd>
                  <Address of={settings.firm} />
                </dd>
              </dl>
            ) : (
              !problem && <p>Reading the network.</p>
            )}
            {rows?.length === 0 && <p>Nobody has used it yet.</p>}
            {rows && rows.length > 0 && (
              <ul className="rows">
                {rows.slice(0, 20).map((r) => (
                  <li key={r.key}>
                    <span>
                      {r.what} <span className="muted">{day(r.at)}</span>
                    </span>
                    <Address of={r.wallet} />
                  </li>
                ))}
              </ul>
            )}
            <p className="muted measure">
              No company names and no amounts.{' '}
              <a href={`${explorer('address', CUTIN)}#events`} target="_blank" rel="noreferrer">
                Payments and all other events
              </a>{' '}
              are on BscScan.
            </p>
          </section>
        </>
      }
    >
      {(ready) =>
        settings &&
        (settings.firm.toLowerCase() === ready.wallet.address.toLowerCase() ? (
          <Money key={ready.wallet.address} {...ready} />
        ) : (
          <section className="panel">
            <h2>This is not the firm's wallet</h2>
            <p className="measure">
              Only <Address of={settings.firm} /> can open and withdraw the firm's money.
            </p>
          </section>
        ))
      }
    </WalletPage>
  );
}

function Money({ wallet, work, version, refresh }: Ready) {
  const [handles, setHandles] = useState<{ owed: Hex; balance: Hex }>();
  const [shown, setShown] = useState<Partial<Record<Hex, bigint>>>({});
  const [done, setDone] = useState('');
  const { run, setProblem } = work;
  useEffect(() => {
    fresh((at) =>
      Promise.all([
        pub.readContract({ ...cutIn, functionName: 'unpaidFirm', ...at }),
        pub.readContract({
          address: TOKEN,
          abi: tokenAbi,
          functionName: 'confidentialBalanceOf',
          args: [wallet.address],
          ...at,
        }),
      ]),
    ).then(
      ([owed, balance]) => {
        setHandles({ owed, balance });
      },
      (error: unknown) => {
        setProblem(problemOf(error));
      },
    );
  }, [wallet, version, setProblem]);

  const line = (label: string, handle: Hex, contract: Hex) => (
    <li>
      <span>{label}</span>
      {handle === zeroHash || shown[handle] !== undefined ? (
        <strong>{usd(shown[handle] ?? 0n)}</strong>
      ) : (
        <Button
          work={work}
          second
          onPress={() =>
            void run('Opening the amount.', 'about 10 seconds', async () => {
              const units = await open(wallet, handle, contract);
              setShown((s) => ({ ...s, [handle]: units }));
            })
          }
        >
          Open
        </Button>
      )}
    </li>
  );
  const withdraw = async () => {
    setDone('');
    const ok = await run('Withdrawing.', 'a few seconds', () =>
      send(wallet, 'withdraw', {
        to: CUTIN,
        data: encodeFunctionData({ abi: cutInAbi, functionName: 'firmWithdraw' }),
      }),
    );
    if (ok) setDone('Withdrawn. The amount stays sealed for everyone else.');
    refresh();
  };
  return (
    <section className="panel">
      <h2>The firm's money</h2>
      {handles && (
        <ul className="rows">
          {line('Owed to the firm', handles.owed, CUTIN)}
          {line('Test dollars in this wallet', handles.balance, TOKEN)}
        </ul>
      )}
      <Button work={work} onPress={() => void withdraw()}>
        Withdraw everything
      </Button>
      <Status work={work}>{done && <p>{done}</p>}</Status>
    </section>
  );
}
