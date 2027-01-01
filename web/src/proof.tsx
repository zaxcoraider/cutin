import { Page } from './parts.js';
import { addressLink, demoRun, dollars, mainRun, recordedOn, same, sourceLink, txLink } from './record.js';

const ACL = '0x9Adac873Ae2f737AF011f0778305Cff0B220ac36';
const RPC = 'https://bsc-testnet-dataseed.bnbchain.org';
const anaFee = demoRun.results.find((r) => r.what === 'Ana fee');
const ask = (wallet: string) =>
  `cast call ${ACL} "persistAllowed(bytes32,address)(bool)" ${anaFee?.handle ?? ''} ${wallet} --rpc-url ${RPC}`;
const claim = demoRun.transactions.find((t) => t.step === 'one claimBatch pays Ana and Ben');

const READERS = [
  { what: 'Company name in an introduction', who: 'Nobody, not even through the contract' },
  { what: 'Who introduced a client', who: 'Nobody. The client seals it in its own browser' },
  { what: 'Whether the client confirmed an introduction', who: 'Only the introducer who sealed it' },
  { what: "An introducer's fee", who: 'That introducer' },
  { what: 'A payment', who: 'The wallet that paid' },
  { what: 'Cashback', who: 'The client' },
  { what: "The firm's share", who: 'The firm. A smaller share tells it that some introduction won' },
  {
    what: "The client's web address at sign-up",
    who: 'Our identity server during the check, and anyone who opens the proof file while it is online',
  },
  { what: 'Which wallet joined, paid or claimed, and when', who: 'Everyone' },
];

type Row = { step: string; hash: string; gas: string };
const Transactions = ({ rows }: { rows: Row[] }) => (
  <ol className="txs">
    {rows.map((t) => (
      <li key={t.hash}>
        <span>{t.step}</span>
        <a href={txLink(t.hash)} target="_blank" rel="noreferrer">
          {t.hash.slice(0, 10)}…{t.hash.slice(-4)}
        </a>
      </li>
    ))}
  </ol>
);

const main = mainRun.decryptions.filter((d) => d.expected.startsWith('$'));
const refused = mainRun.decryptions.filter((d) => !d.expected.startsWith('$'));

export function Proof() {
  return (
    <Page here="proof">
      <section className="intro">
        <h1>Check it yourself</h1>
        <p className="lead">
          The demo replays a real run on BNB Smart Chain testnet from {recordedOn}. The people are pretend and the money
          is test money. The transactions are real.
        </p>
        <a className="button" href={addressLink(demoRun.contract)} target="_blank" rel="noreferrer">
          Open on BscScan
        </a>
      </section>

      <section>
        <h2>Two minutes, three checks</h2>
        <ol className="checks">
          <li>
            <h3>One transaction paid Ana and Ben</h3>
            <p>
              <a href={txLink(claim?.hash ?? '')} target="_blank" rel="noreferrer">
                Open the claim
              </a>{' '}
              and look at the events. Both got a transfer, and each amount is a 32-byte code instead of a number.
            </p>
          </li>
          <li>
            <h3>Only Ana may open Ana's result</h3>
            <p>
              Zama keeps a public list of who may open each encrypted value. With{' '}
              <a href="https://getfoundry.sh" target="_blank" rel="noreferrer">
                Foundry
              </a>{' '}
              installed, ask it about Ana. It answers <code>true</code>:
            </p>
            <pre tabIndex={0}>{ask(demoRun.people.Ana)}</pre>
            <p>
              Now ask about Ben. It answers <code>false</code>, and so does every other wallet in the demo:
            </p>
            <pre tabIndex={0}>{ask(demoRun.people.Ben)}</pre>
          </li>
          <li>
            <h3>The code is the code we show</h3>
            <p>
              Sourcify compared the published source with the contract and found an exact match:{' '}
              <a href={sourceLink(demoRun.contract)} target="_blank" rel="noreferrer">
                demo contract
              </a>
              ,{' '}
              <a href={sourceLink(mainRun.cutIn)} target="_blank" rel="noreferrer">
                main contract
              </a>
              .
            </p>
          </li>
        </ol>
      </section>

      <section>
        <h2>Can the public see who won?</h2>
        <p className="measure">
          We tested it on the real testnet. Four companies were each sealed twice: first by somebody who only guessed
          the name, then by the real introducer. Five clients joined. The four guessers were right and still got $0.
          Then we compared what the transactions show in public: each event, each step of the encrypted calculation, and
          the network fee.
        </p>
        <table className="plain whole">
          <thead>
            <tr>
              <th scope="col">What the public sees</th>
              <th scope="col">Won</th>
              <th scope="col">Lost</th>
              <th scope="col">Look</th>
            </tr>
          </thead>
          <tbody>
            {same.rows.map((r) => (
              <tr key={r.what}>
                <th scope="row">{r.what}</th>
                <td>{r.winners}</td>
                <td>{r.losers}</td>
                <td>{r.same ? 'Same' : 'Different'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="measure">
          In the last three rows, "won" means a client that somebody introduced. Two things differ without showing who
          won: the first encrypted transaction in a block costs 4 gas more, and the first private payment a wallet ever
          gets takes other steps.
        </p>
        <p className="measure">
          Look at two claims side by side:{' '}
          <a href={txLink(same.runs[1].singles[1].hash)} target="_blank" rel="noreferrer">
            this one paid $40
          </a>
          ,{' '}
          <a href={txLink(same.runs[1].singles[0].hash)} target="_blank" rel="noreferrer">
            this one paid $0
          </a>
          . Or repeat the whole check in the project's folder. It needs no wallet and no key:
        </p>
        <pre tabIndex={0}>node scripts/same-record-check.ts</pre>
      </section>

      <section>
        <h2>What each person opened</h2>
        <table className="plain">
          <thead>
            <tr>
              <th scope="col">Value</th>
              <th scope="col">Opened by</th>
              <th scope="col">Expected</th>
              <th scope="col">Got</th>
            </tr>
          </thead>
          <tbody>
            {[...demoRun.results, ...main].map((r) => (
              <tr key={`${r.what}${r.reader}`}>
                <th scope="row">{r.what}</th>
                <td>{r.reader}</td>
                <td>{dollars(Number(r.expected.slice(1)))}</td>
                <td>{dollars(Number(r.got.slice(1)))}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="measure">
          The first {demoRun.results.length} are the demo. The rest are a run on the main contract. In that run,{' '}
          {refused.length} other wallets also tried to open the winner's fee, and all were refused.
        </p>
      </section>

      <section>
        <h2>Who can read each value</h2>
        <dl className="readers">
          {READERS.map((r) => (
            <div key={r.what}>
              <dt>{r.what}</dt>
              <dd>{r.who}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section>
        <h2>How it stays sealed</h2>
        <p className="measure">
          CutIn uses Zama's fully homomorphic encryption (FHE). The contract can compare and split encrypted values
          without opening them. What the blockchain stores is a handle, a code that points to an encrypted value. Zama's
          network opens a value only for a wallet on that value's list.
        </p>
        <p className="measure">
          A plain hash would not be enough. Company names are easy to guess, so anyone could hash them all and compare.
        </p>
      </section>

      <section>
        <h2>Every transaction</h2>
        <h3>The demo, {demoRun.transactions.length} transactions</h3>
        <Transactions rows={demoRun.transactions} />
        <h3>The main contract, {mainRun.txs.length} transactions</h3>
        <Transactions rows={mainRun.txs} />
      </section>
    </Page>
  );
}
