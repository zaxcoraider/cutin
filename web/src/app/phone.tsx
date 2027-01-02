// Phone browsers have no wallet extensions. A wallet app shows a website its wallet only in the app's own browser, so
// this helps the visitor to open the page there.
import { PRIVATE } from './private.js';
import { Share } from './ui.js';

/** Read before the page removes what comes after the # sign. That part is private, so no other company may get it. */
const PRIVATE_LINK = location.hash.includes('=') ? location.href : undefined;

const isPhone =
  /Android|iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1); // an iPad says that it is a Mac

const page = `${location.origin}${location.pathname}`;
/** Both wallets document these links. They go through the wallet company's website, which can then see this address. */
const APPS = [
  { name: 'MetaMask', href: `https://link.metamask.io/dapp/${page.replace(/^https?:\/\//, '')}` },
  {
    name: 'OKX Wallet',
    href: `https://web3.okx.com/download?deeplink=${encodeURIComponent(`okx://wallet/dapp/url?dappUrl=${encodeURIComponent(page)}`)}`,
  },
];

/** `link` is the visitor's private link, when one was opened earlier. It is only copied, never sent through a website. */
export function OwnWalletHelp({ link = PRIVATE_LINK }: { link?: string }) {
  if (!isPhone)
    return (
      <p className="muted">To use your own wallet, open this page in a browser that has one, like MetaMask or Rabby.</p>
    );
  // In private mode these links would show the visitor's internet address to the wallet company.
  const canOpen = !link && !PRIVATE;
  return (
    <>
      <h3>Have a wallet app?</h3>
      <p className="muted">
        {canOpen
          ? 'On a phone, your wallet only works in its own browser. Open this page there.'
          : 'On a phone, your wallet only works in its own browser. Copy this link and paste it there.'}
        {PRIVATE && ' Then turn on private mode again.'}
      </p>
      {canOpen && (
        <div className="wallets">
          {APPS.map(({ name, href }) => (
            <a key={name} className="button second" href={href} rel="noreferrer">
              Open in {name}
            </a>
          ))}
        </div>
      )}
      {canOpen && <p className="muted">Another wallet, like Rabby? Copy this link and paste it in its browser.</p>}
      <Share link={link ?? page}>Copy the link</Share>
    </>
  );
}
