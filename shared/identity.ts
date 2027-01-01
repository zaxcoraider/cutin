// Company names, shared by the website (browser) and the identity server. Both must turn the same name into the
// same number, so neither may have its own copy of these functions.
import { getDomain } from 'tldts';
import { keccak256, toHex } from 'viem';

export type DomainProblem = 'INVALID_DOMAIN' | 'FREE_EMAIL_PROVIDER';
export class DomainError extends Error {
  readonly code: DomainProblem;
  constructor(code: DomainProblem) {
    super(code);
    this.code = code;
  }
}

/** Anyone can have an address here, so the domain does not stand for a company. */
const FREE_EMAIL = new Set(
  `gmail.com googlemail.com outlook.com hotmail.com live.com msn.com yahoo.com ymail.com rocketmail.com aol.com
  icloud.com me.com mac.com proton.me protonmail.com protonmail.ch pm.me tutanota.com tutanota.de tuta.com tuta.io
  tutamail.com keemail.me gmx.com gmx.de gmx.net gmx.at gmx.ch web.de freenet.de t-online.de mail.com email.com
  zoho.com zohomail.com zohomail.in fastmail.com fastmail.fm hey.com hushmail.com mailbox.org posteo.de disroot.org
  riseup.net yandex.com yandex.ru ya.ru mail.ru bk.ru inbox.ru list.ru rambler.ru qq.com foxmail.com 163.com 126.com
  yeah.net sina.com sina.cn sohu.com aliyun.com naver.com daum.net hanmail.net rediffmail.com orange.fr wanadoo.fr
  free.fr sfr.fr laposte.net libero.it virgilio.it alice.it tiscali.it seznam.cz wp.pl o2.pl onet.pl interia.pl
  uol.com.br bol.com.br terra.com.br comcast.net verizon.net att.net sbcglobal.net bellsouth.net cox.net charter.net
  btinternet.com sky.com virginmedia.com ntlworld.com bigpond.com optusnet.com.au shaw.ca rogers.com mailinator.com
  guerrillamail.com 10minutemail.com yopmail.com temp-mail.org tempmail.com trashmail.com sharklasers.com
  maildrop.cc getnada.com dispostable.com throwawaymail.com duck.com simplelogin.com anonaddy.com`.split(/\s+/),
);
const isFreeEmail = (domain: string) =>
  FREE_EMAIL.has(domain) || /^(yahoo|ymail|hotmail|outlook|live)\.(com?\.)?[a-z]{2,3}$/.test(domain);

/** Names that never belong to a public website. ".example" is allowed: it marks pretend companies. */
const NOT_PUBLIC = new Set(
  'localhost local internal intranet lan home corp private test invalid onion arpa alt'.split(' '),
);

/**
 * "Ana@www.pay.Acme.com. " -> "acme.com". Throws DomainError. Every name becomes its main domain, so one company cannot
 * join again with a subdomain. The Public Suffix List knows which endings are shared: "acme.co.uk", "acme.vercel.app" and
 * "acme.github.io" are main domains, while "co.uk", "vercel.app" and "github.io" stand for no company.
 */
export function normalizeDomain(input: string): string {
  const bad = () => new DomainError('INVALID_DOMAIN');
  const text = input.trim();
  if (text.length > 320) throw bad();
  const parts = text.split('@');
  if (parts.length > 2 || (parts.length === 2 && parts[0] === '')) throw bad();
  const name = parts.at(-1) ?? '';
  // The URL parser below accepts paths, ports and escapes. A domain has none of them.
  if (/[\s/\\:?#[\]%<>^|]/.test(name)) throw bad();

  let domain: string;
  try {
    domain = new URL(`https://${name}`).hostname; // lower-cases and converts to ASCII, the same way in browser and Node
  } catch {
    throw bad();
  }
  if (domain.endsWith('.')) domain = domain.slice(0, -1);

  const labels = domain.split('.');
  const tld = labels.at(-1) ?? '';
  if (domain.length > 253 || labels.length < 2) throw bad();
  if (!labels.every((l) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) throw bad();
  if (!/^([a-z]{2,}|xn--[a-z0-9-]+)$/.test(tld)) throw bad(); // also refuses IP addresses
  if (NOT_PUBLIC.has(tld)) throw bad();
  const main = getDomain(domain, { allowPrivateDomains: true });
  if (isFreeEmail(domain) || (main && isFreeEmail(main))) throw new DomainError('FREE_EMAIL_PROVIDER');
  if (!main) throw bad(); // the ending itself, like co.uk or vercel.app
  return main;
}

/** The number that gets sealed: keccak256("cutin:v1:" + domain), cut to its first 128 bits. */
export const companyId = (domain: string): bigint =>
  BigInt(keccak256(toHex(`cutin:v1:${normalizeDomain(domain)}`)).slice(0, 34));

/** Pretend companies end in ".example". Nobody can own such a name on the real internet. */
export const isPretendCompany = (domain: string): boolean => normalizeDomain(domain).endsWith('.example');

/** The file that proves control of a website. */
export const PROOF_PATH = '/.well-known/cutin.txt';
