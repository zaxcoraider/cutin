// The demo's payment in 3D. A piece opens only after its amount was really decrypted, and shows that amount.
import { KEYS, type Key, payment } from './slice.js';
import { fontReady, lean, makeStage, span } from './stage.js';

export type Opened = Partial<Record<Key, string>>;
export type DemoWorld = { show: (opened: Opened) => void; stop: () => void };

const PARTED = 2.3; // seconds from the first cut until the pieces are apart
const LIFT = 1.2;

export async function startDemo(canvas: HTMLCanvasElement, el: HTMLElement, onLost: () => void): Promise<DemoWorld> {
  await fontReady();
  const stage = makeStage(canvas, { onLost });
  let opened: Opened = {};
  let words: ReturnType<typeof payment>['words'] | undefined;
  stage.view(el, 2.2, (root, scene, materials) => {
    const p = payment(root, scene, materials, 0.42);
    ({ words } = p);
    let cutting = 0;
    const lifting: Record<Key, number> = { firm: 0, mine: 0, back: 0 };
    return (v, dt) => {
      if (KEYS.some((k) => opened[k] !== undefined)) cutting = v.still ? 10 : cutting + dt;
      for (const k of KEYS)
        if (opened[k] !== undefined && cutting > PARTED - 0.3) lifting[k] = v.still ? 10 : lifting[k] + dt;
      const off = (k: Key) => span(lifting[k], 0, LIFT);
      p.glass(1, { firm: off('firm'), mine: off('mine'), back: off('back') });
      p.part(span(cutting, 1, PARTED), v);
      p.cut(cutting, v);
      lean(v, 0.3, -0.42, 0.4);
      root.position.y = v.still ? 0 : Math.sin(v.t * 0.9) * 0.05;
    };
  });
  await stage.start();
  return {
    show: (next) => {
      for (const k of KEYS) if (next[k] !== undefined && next[k] !== opened[k]) words?.[k].set(next[k]);
      opened = next;
    },
    stop: stage.stop,
  };
}
