// Moves everything in a wallet made by this page to the visitor's own wallet.
import { useState } from 'react';
import { type Hex, encodeFunctionData, isAddress } from 'viem';

import { pub, send } from './chain.js';
import { CUTIN, TOKEN, tokenAbi } from './config.js';
import { Button, type Ready } from './ui.js';

/** Contracts could lock the money in. Wallets with extra functions (EIP-7702) have a short code that starts like this. */
const isContract = async (address: Hex) => {
  const code = await pub.getCode({ address });
  return code !== undefined && !code.startsWith('0xef0100');
};

type Props = Pick<Ready, 'wallet' | 'work' | 'refresh'> & { handle: Hex; onMoved: (to: Hex) => void };
export function Move({ wallet, work, refresh, handle, onMoved }: Props) {
  const [text, setText] = useState<string>(wallet.from?.address ?? '');
  const [problem, setProblem] = useState('');
  const press = async () => {
    const to = text.trim();
    const isOurs = [wallet.address, CUTIN, TOKEN].some((a) => a.toLowerCase() === to.toLowerCase());
    if (!isAddress(to) || BigInt(to) === 0n || isOurs) {
      setProblem('Paste the address of your own wallet. It starts with 0x and has 42 characters.');
      return;
    }
    setProblem('');
    await work.run('Sending it to your own wallet.', 'a few seconds', async () => {
      if (await isContract(to)) {
        setProblem('This is the address of a contract, not of a wallet. Nothing was sent.');
        return;
      }
      // The sealed balance itself is the amount, so nobody sees how much it is, and nothing is left behind.
      const data = encodeFunctionData({ abi: tokenAbi, functionName: 'confidentialTransfer', args: [to, handle] });
      await send(wallet, 'move', { to: TOKEN, data });
      onMoved(to);
    });
    refresh();
  };
  return (
    <div className="field">
      <h3>Move it to your own wallet</h3>
      <label htmlFor="move-to">Address of your own wallet</label>
      <input
        id="move-to"
        value={text}
        placeholder="0x…"
        autoComplete="off"
        spellCheck={false}
        aria-describedby="move-note"
        onChange={(e) => {
          setText(e.target.value);
          setProblem('');
        }}
      />
      <p id="move-note" className={problem ? 'problem' : 'muted'}>
        {problem ||
          'Anyone can then see that these two wallets belong together, and you can’t undo that. The amount stays sealed.'}
      </p>
      <Button work={work} second onPress={() => void press()}>
        Send all of it
      </Button>
    </div>
  );
}
