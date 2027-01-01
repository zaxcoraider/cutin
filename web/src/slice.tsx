import { useEffect, useRef, useState } from 'react';

import type { Reader } from '../../shared/demo.js';
import { MoneyStrip, type Piece } from './parts.js';
import { dollars } from './record.js';
import type { DemoWorld, Opened } from './world/demo.js';

/** The payment as a gold bar under black glass. Opening a result uncovers that piece with its decrypted amount. */
export function GoldSlice({ open, money }: { open: Piece[]; money: Partial<Record<Reader, number>> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const world = useRef<DemoWorld>(undefined);
  const [is3d, setIs3d] = useState(false);
  const text = (id: Piece) => (open.includes(id) && money[id] !== undefined ? dollars(money[id]) : undefined);
  const firm = text('firm');
  const mine = text('ana');
  const back = text('client');

  useEffect(() => {
    let left = false;
    // Without 3D the flat drawing of the same payment stays.
    const flat = () => {
      world.current = undefined;
      if (!left) setIs3d(false);
    };
    const load = async () => {
      const el = canvas.current;
      if (!el) return;
      try {
        const { startDemo } = await import('./world/demo.js');
        if (left) return;
        const started = await startDemo(el, el, flat);
        // The page can be closed while the 3D was getting ready.
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        if (left) {
          started.stop();
          return;
        }
        world.current = started;
        setIs3d(true);
      } catch {
        flat();
      }
    };
    void load();
    return () => {
      left = true;
      world.current?.stop();
      world.current = undefined;
    };
  }, []);

  useEffect(() => {
    const opened: Opened = {};
    if (firm) opened.firm = firm;
    if (mine) opened.mine = mine;
    if (back) opened.back = back;
    world.current?.show(opened);
  }, [is3d, firm, mine, back]);

  const label =
    open.length === 0
      ? 'One payment, sealed in black glass.'
      : `A payment cut in three. Open: ${[firm && `firm ${firm}`, mine && `Ana ${mine}`, back && `client ${back}`].filter(Boolean).join(', ')}.`;
  return (
    <>
      <div className={is3d ? 'slice is-3d' : 'slice'}>
        <canvas ref={canvas} role={is3d ? 'img' : undefined} aria-label={is3d ? label : undefined} />
        {!is3d && <MoneyStrip open={open} />}
      </div>
      <p className="muted">{is3d ? 'Small pieces are drawn larger.' : 'Drawn to scale.'}</p>
    </>
  );
}
