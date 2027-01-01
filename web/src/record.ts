// The recorded run. Every number and link on the site comes from these two files, written by the testnet scripts.
import main from '../../deployments-public/bsc-testnet.json';
import demo from '../../docs/demo-run.json';
import sameResult from '../../docs/same-record-result.json';
import sameTest from '../../docs/same-record.json';

export const demoRun = demo;
export const mainRun = main;
/** The winner and loser comparison, made by scripts/same-record.ts and same-record-check.ts. */
export const same = { ...sameTest, ...sameResult };
if (!same.same || !same.control) throw new Error('The comparison found a difference: do not publish it');

const EXPLORER = 'https://testnet.bscscan.com';
export const txLink = (hash: string) => `${EXPLORER}/tx/${hash}`;
export const addressLink = (address: string) => `${EXPLORER}/address/${address}`;
export const sourceLink = (address: string) => `https://sourcify.dev/server/repo-ui/97/${address}`;

export const recordedOn = new Date(demo.recordedAt).toLocaleDateString('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** "$10000" -> 10000 */
const amount = (what: string) => {
  const result = demo.results.find((r) => r.what === what);
  if (!result?.ok) throw new Error(`No recorded result: ${what}`);
  return Number(result.got.slice(1));
};
export const amounts = {
  payment: amount('payment'),
  ana: amount('Ana fee'),
  ben: amount('Ben fee'),
  client: amount('client cashback'),
  firm: amount('firm share'),
};
export const dollars = (n: number, cents = false) =>
  n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: cents ? 2 : 0 });

export const step = (name: string) => {
  const found = demo.transactions.find((t) => t.step === name);
  if (!found) throw new Error(`No recorded step: ${name}`);
  return found;
};
