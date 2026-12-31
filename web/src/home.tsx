import { Bar, MoneyStrip, Page } from './parts.js';
import { amounts, dollars } from './record.js';

const SEES = [
  { what: "The client's name that Ana sealed", ana: 'Yes', ben: 'No', firm: 'No', all: 'No' },
  { what: "Ana's cut", ana: 'Yes', ben: 'No', firm: 'That someone earned one', all: 'No' },
  { what: "Ben's result", ana: 'No', ben: 'Yes', firm: 'No', all: 'No' },
  { what: 'What the client paid', ana: 'Can work it out from the cut', ben: 'No', firm: 'Its own total', all: 'No' },
  { what: 'Which wallets joined, paid or claimed, and when', ana: 'Yes', ben: 'Yes', firm: 'Yes', all: 'Yes' },
];

export function Home() {
  return (
    <Page>
      <section className="hero">
        <h1>
          Introduce in secret.
          <br />
          Still get your cut.
        </h1>
        <div className="hero-text">
          <p className="lead">
            Seal a client's name before you introduce them. If they pay, your fee is paid automatically.
          </p>
          <a className="button" href="/demo">
            Try the demo
          </a>
          <a className="second-link" href="/demo#recorded">
            Watch the recording
          </a>
          <p className="muted">No wallet. Test money only.</p>
        </div>
        <figure className="payment">
          <figcaption>
            <span>
              Payment from <Bar label="a sealed client" />
            </span>
            <strong>{dollars(amounts.payment)}</strong>
          </figcaption>
          <MoneyStrip open={['firm', 'ana', 'client']} onLoad />
          <dl className="split">
            <div className="firm">
              <dt>Firm</dt>
              <dd>{dollars(amounts.firm)}</dd>
            </div>
            <div className="ana">
              <dt>Ana, the introducer</dt>
              <dd>{dollars(amounts.ana)}</dd>
            </div>
            <div className="client">
              <dt>Client cashback</dt>
              <dd>{dollars(amounts.client)}</dd>
            </div>
          </dl>
        </figure>
      </section>

      <section>
        <h2>How it works</h2>
        <ol className="steps">
          <li>
            <h3>Seal the name</h3>
            <p>Only you know it.</p>
          </li>
          <li>
            <h3>They sign up</h3>
            <p>Names are compared without opening them.</p>
          </li>
          <li>
            <h3>They pay</h3>
            <p>Your cut goes to you.</p>
          </li>
        </ol>
      </section>

      <section>
        <h2>Who can see what</h2>
        <p className="measure">
          Ana introduced the client who paid. Ben sealed a different company. Here is what each of them can find out.
        </p>
        <table className="sees">
          <thead>
            <tr>
              <th scope="col">What</th>
              <th scope="col">Ana</th>
              <th scope="col">Ben</th>
              <th scope="col">Firm</th>
              <th scope="col">Public</th>
            </tr>
          </thead>
          <tbody>
            {SEES.map((row) => (
              <tr key={row.what}>
                <th scope="row">{row.what}</th>
                <td data-who="Ana">{row.ana}</td>
                <td data-who="Ben">{row.ben}</td>
                <td data-who="Firm">{row.firm}</td>
                <td data-who="Public">{row.all}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2>What it can't do</h2>
        <ul className="limits">
          <li>
            <strong>Stop payments outside the app.</strong> If the firm and the client pay each other directly, CutIn
            can't see it. The cashback gives the client a reason to stay.
          </li>
          <li>
            <strong>Hide wallets.</strong> Anyone can see which wallet did something and when. Names and amounts stay
            sealed.
          </li>
          <li>
            <strong>Stop all guessing.</strong> Someone could seal many companies and hope. Deposits and limits make
            that expensive, not impossible.
          </li>
        </ul>
      </section>
    </Page>
  );
}
