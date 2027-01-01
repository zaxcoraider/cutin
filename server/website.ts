// Fetches the proof file from a client's website. The address comes from a stranger, so the server must never be
// tricked into reading something on a private network.
import { type LookupAddress, lookup } from 'node:dns';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';

import { PROOF_PATH } from '../shared/identity.js';

export type WebsiteProblem = 'FILE_NOT_FOUND' | 'FILE_WRONG' | 'SITE_REDIRECTS' | 'SITE_UNREACHABLE';
export const MAX_BYTES = 1024;
const TIME_LIMIT = 5_000;

const blocked = new BlockList();
for (const range of `0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24
  192.0.2.0/24 192.31.196.0/24 192.52.193.0/24 192.88.99.0/24 192.168.0.0/16 192.175.48.0/24 198.18.0.0/15
  198.51.100.0/24 203.0.113.0/24 224.0.0.0/4 240.0.0.0/4 168.63.129.16/32`.split(/\s+/)) {
  const [net, bits] = range.split('/');
  blocked.addSubnet(net, Number(bits), 'ipv4');
}
// Inside the public IPv6 range: Teredo and other special blocks, documentation, and 6to4 (which hides an IPv4 address).
for (const range of ['2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20']) {
  const [net, bits] = range.split('/');
  blocked.addSubnet(net, Number(bits), 'ipv6');
}
const publicV6 = new BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');

/** True only for ordinary public internet addresses. */
export function isPublicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return !blocked.check(address, 'ipv4');
  if (version === 6) return publicV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
  return false;
}

export type Resolve = (domain: string) => Promise<LookupAddress[]>;
const resolveAll: Resolve = (domain) =>
  new Promise((ok, fail) => {
    lookup(domain, { all: true }, (error, addresses) => {
      if (error) fail(error);
      else ok(addresses);
    });
  });

/** Only the tests change these. The server always uses the defaults. */
export type FetchOptions = {
  resolve?: Resolve;
  isAllowed?: (address: string) => boolean;
  port?: number;
  ca?: string;
  timeLimit?: number;
};

/**
 * Checks that https://<domain>/.well-known/cutin.txt says exactly `expected`. Returns the problem, or null if it does.
 * Many sites send acme.com to www.acme.com. No redirect is ever followed: the www address is asked directly instead,
 * with all the same checks. It belongs to whoever controls the domain.
 */
export async function checkWebsiteFile(
  domain: string,
  expected: string,
  options: FetchOptions = {},
): Promise<WebsiteProblem | null> {
  const problem = await checkOne(domain, expected, options);
  if (problem !== 'SITE_REDIRECTS') return problem;
  const www = await checkOne(`www.${domain}`, expected, options);
  return www === 'SITE_UNREACHABLE' ? problem : www; // without a www address, the redirect is what to tell
}

async function checkOne(domain: string, expected: string, options: FetchOptions = {}): Promise<WebsiteProblem | null> {
  const { resolve = resolveAll, isAllowed = isPublicAddress, port = 443, ca, timeLimit = TIME_LIMIT } = options;
  let timer: NodeJS.Timeout | undefined;
  const stop = new AbortController();
  const tooLate = new Promise<WebsiteProblem>((done) => {
    timer = setTimeout(() => {
      stop.abort();
      done('SITE_UNREACHABLE');
    }, timeLimit);
  });

  const check = async (): Promise<WebsiteProblem | null> => {
    const addresses = await resolve(domain);
    // One private address among public ones is already suspicious, so all of them must be public.
    if (addresses.length === 0 || !addresses.every((a) => isAllowed(a.address))) return 'SITE_UNREACHABLE';
    const target = addresses.find((a) => a.family === 4) ?? addresses[0];
    if (stop.signal.aborted) return 'SITE_UNREACHABLE';

    return new Promise((done) => {
      const req = request(
        {
          host: domain,
          servername: domain,
          port,
          path: PROOF_PATH,
          method: 'GET',
          agent: false,
          ca,
          signal: stop.signal,
          headers: { accept: 'text/plain', 'accept-encoding': 'identity', 'user-agent': 'CutIn-website-check' },
          // Connect to the address that was just checked. Without this, a second lookup could give another one.
          lookup: (_name, wanted, callback) => {
            if (wanted.all) callback(null, [target]);
            else callback(null, target.address, target.family);
          },
        },
        (res) => {
          const finish = (problem: WebsiteProblem | null) => {
            done(problem);
            req.destroy();
          };
          const status = res.statusCode ?? 0;
          if (status >= 300 && status < 400) {
            finish('SITE_REDIRECTS');
            return;
          }
          if (status !== 200) {
            finish('FILE_NOT_FOUND');
            return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_BYTES) finish('FILE_WRONG');
            else chunks.push(chunk);
          });
          res.on('end', () => {
            // Most editors add one line break at the end. Nothing else may differ.
            const text = Buffer.concat(chunks)
              .toString('utf8')
              .replace(/\r?\n$/, '');
            finish(res.complete && text === expected ? null : 'FILE_WRONG');
          });
          res.on('error', () => {
            finish('SITE_UNREACHABLE');
          });
        },
      );
      req.on('error', () => {
        done('SITE_UNREACHABLE');
      });
      req.end();
    });
  };

  try {
    return await Promise.race([check(), tooLate]);
  } catch {
    return 'SITE_UNREACHABLE';
  } finally {
    clearTimeout(timer);
  }
}
