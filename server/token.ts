// The token proves that this server started the check for this domain, wallet and contract. The server stores nothing.
import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

export const TOKEN_LIFETIME = 3_600; // seconds

export type TokenSubject = { domain: string; wallet: string; contract: string };

/** Separate keys for tokens and company tags, both made from TAG_SECRET, so one can never stand in for the other. */
const tokenKey = (tagSecret: Buffer) => Buffer.from(hkdfSync('sha256', tagSecret, '', 'cutin:v1:website-token', 32));
const mac = (secret: Buffer, expires: string, nonce: string, { domain, wallet, contract }: TokenSubject) =>
  createHmac('sha256', tokenKey(secret))
    .update([expires, nonce, domain, wallet.toLowerCase(), contract.toLowerCase()].join('|'))
    .digest();

/** The token says nothing about the domain or wallet: without the key it looks random. */
export function makeToken(secret: Buffer, subject: TokenSubject, now: number): string {
  const expires = String(now + TOKEN_LIFETIME);
  const nonce = randomBytes(16).toString('hex');
  return `${expires}.${nonce}.${mac(secret, expires, nonce, subject).toString('hex')}`;
}

export function checkToken(
  secret: Buffer,
  subject: TokenSubject,
  token: string,
  now: number,
): 'TOKEN_INVALID' | 'TOKEN_EXPIRED' | null {
  const match = /^(\d{1,12})\.([0-9a-f]{32})\.([0-9a-f]{64})$/.exec(token);
  if (!match) return 'TOKEN_INVALID';
  const [, expires, nonce, given] = match;
  if (!timingSafeEqual(Buffer.from(given, 'hex'), mac(secret, expires, nonce, subject))) return 'TOKEN_INVALID';
  return Number(expires) < now ? 'TOKEN_EXPIRED' : null;
}

/** What the public file contains: a fingerprint of the token. The token itself stays with the client, so a visitor who
 *  reads the file can neither finish the check nor find out which wallet it belongs to. */
export const fileContent = (token: string) => `cutin-verification=${createHash('sha256').update(token).digest('hex')}`;

/** The public tag that lets each company join once: HMAC(TAG_SECRET, domain). */
export const makeCompanyTag = (secret: Buffer, domain: string) =>
  `0x${createHmac('sha256', secret).update(domain).digest('hex')}` as const;
