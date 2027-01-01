import { Fragment, type ReactNode } from 'react';

import { amounts, dollars } from './record.js';

/** A company name. Sealed: a solid bar, and screen readers hear "sealed name" instead of the name. */
export function SealedName({ name, sealed }: { name: string; sealed: boolean }) {
  return (
    <span className={sealed ? 'name is-sealed' : 'name'}>
      <span aria-hidden={sealed}>{name}</span>
      {sealed && <span className="hidden">sealed name</span>}
    </span>
  );
}
/** A sealed name when the page itself must not reveal which one it is. */
export const Bar = ({ label = 'sealed name' }: { label?: string }) => (
  <span className="bar">
    <span className="hidden">{label}</span>
  </span>
);

export type Piece = 'firm' | 'ana' | 'client';
const PIECES: { id: Piece; share: number }[] = [
  { id: 'firm', share: amounts.firm },
  { id: 'ana', share: amounts.ana },
  { id: 'client', share: amounts.client },
];
/** One payment, drawn to scale. A cut appears next to every piece that somebody has opened. */
export function MoneyStrip({ open }: { open: Piece[] }) {
  const isOpen = (id: Piece) => open.includes(id);
  const text =
    open.length === 0
      ? `One payment. How it is split is sealed.`
      : PIECES.filter((p) => isOpen(p.id))
          .map((p) => `${{ firm: 'Firm', ana: 'Ana', client: 'Client' }[p.id]} ${dollars(p.share)}`)
          .join(', ');
  return (
    <div className="strip" role="img" aria-label={text}>
      {PIECES.map((p, i) => {
        const cut = i > 0 && (isOpen(p.id) || isOpen(PIECES[i - 1].id));
        return (
          <Fragment key={p.id}>
            {i > 0 && <span className={cut ? 'cut is-cut' : 'cut'} />}
            <span className={isOpen(p.id) ? `piece is-open ${p.id}` : 'piece'} style={{ flexGrow: p.share }} />
          </Fragment>
        );
      })}
    </div>
  );
}

type PageProps = { here?: 'demo' | 'proof' | 'use'; className?: string; children: ReactNode };
export function Page({ here, className, children }: PageProps) {
  return (
    <div className={className}>
      <a className="skip" href="#main">
        Skip to the content
      </a>
      <header className="top">
        <a className="logo" href="/" aria-label="CutIn">
          Cut
          <i aria-hidden="true" />
          In
        </a>
        <nav className="switch" aria-label="Main">
          <a href="/demo" aria-current={here === 'demo' ? 'page' : undefined}>
            Demo
          </a>
          <a href="/introduce" aria-current={here === 'use' ? 'page' : undefined}>
            Use it
          </a>
          <a href="/proof" aria-current={here === 'proof' ? 'page' : undefined}>
            Proof
          </a>
        </nav>
      </header>
      <main id="main" tabIndex={-1}>
        {children}
      </main>
      <footer>
        <span>BNB Smart Chain testnet, with Zama and Nym. Test money only. Not audited.</span>
        <a href="https://github.com/zaxcoraider/cutin">GitHub</a>
      </footer>
    </div>
  );
}
