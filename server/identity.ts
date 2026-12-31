// Proves which company a client works for, then seals and signs it. It never sees an introducer's company name:
// introductions are sealed in the introducer's browser and sent straight to the contract.
import { type Hex, type LocalAccount, isAddress, zeroAddress } from 'viem';

import { DomainError, PROOF_PATH, companyId, isPretendCompany, normalizeDomain } from '../shared/identity.js';
import { type Limiter, memoryLimiter } from './limits.js';
import { TOKEN_LIFETIME, checkToken, fileContent, makeCompanyTag, makeToken } from './token.js';
import { checkWebsiteFile } from './website.js';

export const SIGNATURE_LIFETIME = 15 * 60; // seconds
const MAX_BODY = 2_048;

/** Every error a visitor can get. The website turns these into friendly text. */
const STATUS = {
  BAD_REQUEST: 400,
  INVALID_DOMAIN: 400,
  FREE_EMAIL_PROVIDER: 400,
  NOT_A_PRETEND_COMPANY: 400,
  PRETEND_COMPANY: 400,
  TOKEN_INVALID: 403,
  TOKEN_EXPIRED: 403,
  FILE_NOT_FOUND: 422,
  FILE_WRONG: 422,
  SITE_REDIRECTS: 422,
  SITE_UNREACHABLE: 422,
  COMPANY_ALREADY_JOINED: 409,
  WALLET_ALREADY_JOINED: 409,
  TOO_MANY_REQUESTS: 429,
  TRY_AGAIN: 503,
} as const;
export type IdentityError = keyof typeof STATUS;

export type ChainState = { identitySigner: Hex; companyJoined: boolean; walletJoined: boolean };
export type IdentityConfig = {
  chainId: number;
  contract: Hex;
  signer: LocalAccount;
  tagSecret: Buffer;
  /** Reads the contract, after making sure the RPC is on the right chain. */
  readChain: (companyTag: Hex, wallet: Hex) => Promise<ChainState>;
  /** Encrypts the company ID for this contract and this client's wallet. */
  seal: (id: bigint, wallet: Hex) => Promise<{ encryptedId: Hex; proof: Hex }>;
  checkWebsite?: typeof checkWebsiteFile;
  limiter?: Limiter;
  now?: () => number;
};

class Refused extends Error {
  readonly code: IdentityError;
  constructor(code: IdentityError) {
    super(code);
    this.code = code;
  }
}
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });

/** Reads at most MAX_BODY bytes and accepts only the text fields we know. */
async function readBody(request: Request) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new Refused('BAD_REQUEST');
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of (request.body ?? []) as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Refused('BAD_REQUEST');
    chunks.push(chunk);
  }
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Refused('BAD_REQUEST');
  }
  const { domain, wallet, token, mode } = (body ?? {}) as Record<string, unknown>;
  if (typeof domain !== 'string' || typeof wallet !== 'string') throw new Refused('BAD_REQUEST');
  if (!isAddress(wallet) || wallet === zeroAddress) throw new Refused('BAD_REQUEST');
  if (mode !== 'website' && mode !== 'pretend') throw new Refused('BAD_REQUEST');

  const name = normalizeDomain(domain);
  // The name decides, not the visitor: only ".example" may skip the website check.
  const pretend = isPretendCompany(name);
  if (mode === 'pretend' && !pretend) throw new Refused('NOT_A_PRETEND_COMPANY');
  if (mode === 'website' && pretend) throw new Refused('PRETEND_COMPANY');
  return { domain: name, wallet, token: typeof token === 'string' ? token : '', pretend };
}

/** The signature that CutIn's `join` checks. */
export const signJoin = (
  signer: LocalAccount,
  chainId: number,
  contract: Hex,
  message: { client: Hex; encryptedId: Hex; companyTag: Hex; expiry: bigint },
) =>
  signer.signTypedData({
    domain: { name: 'CutIn', version: '1', chainId, verifyingContract: contract },
    types: {
      Join: [
        { name: 'client', type: 'address' },
        { name: 'encryptedId', type: 'bytes32' },
        { name: 'companyTag', type: 'bytes32' },
        { name: 'expiry', type: 'uint256' },
      ],
    },
    primaryType: 'Join',
    message,
  });

export function createIdentityServer(config: IdentityConfig) {
  const { chainId, contract, signer, tagSecret, checkWebsite = checkWebsiteFile } = config;
  const limiter = config.limiter ?? memoryLimiter();
  const now = config.now ?? (() => Math.floor(Date.now() / 1000));

  const limit = (key: string, max: number) => {
    if (!limiter(key, max, 3_600, now())) throw new Refused('TOO_MANY_REQUESTS');
  };
  // Vercel sets this header itself and overwrites whatever a visitor sends.
  const ipOf = (request: Request) => request.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'unknown';

  /** Turns every outcome into an answer. Never logs what the visitor sent. */
  const handler = (name: string, work: (request: Request) => Promise<unknown>) => async (request: Request) => {
    if (request.method !== 'POST') return json({ error: 'BAD_REQUEST' }, 405);
    try {
      return json(await work(request));
    } catch (error) {
      if (error instanceof Refused || error instanceof DomainError)
        return json({ error: error.code }, STATUS[error.code]);
      // Only the type of error: messages can contain request data.
      console.error(`identity ${name}: ${error instanceof Error ? error.name : 'unknown error'}`);
      return json({ error: 'TRY_AGAIN' }, STATUS.TRY_AGAIN);
    }
  };

  const start = handler('start', async (request) => {
    limit(`start ip ${ipOf(request)}`, 30);
    const { domain, wallet, pretend } = await readBody(request);
    limit(`start wallet ${wallet.toLowerCase()}`, 30);
    const token = makeToken(tagSecret, { domain, wallet, contract }, now());
    return {
      domain,
      pretend,
      token,
      expiresIn: TOKEN_LIFETIME,
      file: pretend ? null : { url: `https://${domain}${PROOF_PATH}`, content: fileContent(token) },
    };
  });

  const confirm = handler('confirm', async (request) => {
    limit(`confirm ip ${ipOf(request)}`, 30);
    const { domain, wallet, token, pretend } = await readBody(request);
    const tokenProblem = checkToken(tagSecret, { domain, wallet, contract }, token, now());
    if (tokenProblem) throw new Refused(tokenProblem);
    limit(`confirm wallet ${wallet.toLowerCase()}`, 20); // after the token check, so nobody can use up another's limit

    if (!pretend) {
      const problem = await checkWebsite(domain, fileContent(token));
      if (problem) throw new Refused(problem);
    }

    // Only now, after the proof: otherwise anyone could ask which companies are clients.
    const companyTag = makeCompanyTag(tagSecret, domain);
    const chain = await config.readChain(companyTag, wallet);
    if (chain.identitySigner.toLowerCase() !== signer.address.toLowerCase()) throw new Error('Wrong signer key');
    if (chain.companyJoined) throw new Refused('COMPANY_ALREADY_JOINED');
    if (chain.walletJoined) throw new Refused('WALLET_ALREADY_JOINED');

    const { encryptedId, proof } = await config.seal(companyId(domain), wallet);
    const expiry = now() + SIGNATURE_LIFETIME;
    const signature = await signJoin(signer, chainId, contract, {
      client: wallet,
      encryptedId,
      companyTag,
      expiry: BigInt(expiry),
    });
    return { domain, pretend, encryptedId, proof, companyTag, expiry, signature };
  });

  return { start, confirm };
}
