import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { clientIn, clientLink, introducerIn, introducerLink } from '../shared/links.js';

const ANA = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const ORIGIN = 'https://cutin.example';

void describe('the two private links', () => {
  void it('carry everything after the # sign, which browsers never send', () => {
    for (const link of [clientLink(ORIGIN, ANA), introducerLink(ORIGIN, 7n)]) {
      const { pathname, search } = new URL(link);
      assert.ok(['/client', '/introduce'].includes(pathname));
      assert.equal(search, '');
    }
    assert.equal(introducerIn(new URL(clientLink(ORIGIN, ANA.toLowerCase() as never)).hash), ANA);
    assert.equal(clientIn(new URL(introducerLink(ORIGIN, 7n)).hash), 7n);
  });

  void it('a damaged link never names a wallet', () => {
    const zero = `0x${'0'.repeat(40)}`;
    const swapped = ANA.replace('7099', '7909');
    for (const bad of ['', ANA.slice(0, -1), `${ANA}0`, zero, swapped, 'nobody', '<script>'])
      assert.equal(introducerIn(`#from=${bad}`), null, bad);
    for (const none of ['', '#', '#live', '#client=1']) assert.equal(introducerIn(none), undefined);
    for (const bad of ['#client=', '#client=-1', '#client=1e3', '#client=12345678901', '#from=1', ''])
      assert.equal(clientIn(bad), undefined, bad);
  });
});
