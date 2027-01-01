// One payment as a gold bar in three pieces, each sealed in black glass. Pieces are drawn larger than their real share.
import { BoxGeometry, Group, type Object3D, PointLight, type Scene } from 'three';

import { FRONT, type Materials, type View, add, bar, clamp, engrave, mix, smooth } from './stage.js';

export const KEYS = ['firm', 'mine', 'back'] as const;
export type Key = (typeof KEYS)[number];
const SIZES: Record<Key, number> = { firm: 2.75, mine: 1.15, back: 0.8 };
const TOTAL = SIZES.firm + SIZES.mine + SIZES.back;
const AT: Record<Key, number> = {
  firm: -TOTAL / 2 + SIZES.firm / 2,
  mine: -TOTAL / 2 + SIZES.firm + SIZES.mine / 2,
  back: TOTAL / 2 - SIZES.back / 2,
};

export function payment(root: Group, scene: Scene, { gold, glass, ember }: Materials, firmSize = 0.3) {
  const piece = (key: Key) => {
    const group = new Group();
    add(group, bar(SIZES[key]), gold);
    group.position.x = AT[key];
    root.add(group);
    return { group, shell: add(group, bar(SIZES[key] + 0.012, 0.05), glass) };
  };
  const pieces: Record<Key, { group: Object3D; shell: Object3D }> = {
    firm: piece('firm'),
    mine: piece('mine'),
    back: piece('back'),
  };
  const words: Record<Key, { set: (text: string) => void }> = {
    firm: engrave(pieces.firm.group, '', 2.3, 0.62, firmSize),
    mine: engrave(pieces.mine.group, '', 1.02, 0.62, 0.36),
    back: engrave(pieces.back.group, '', 0.7, 0.62, 0.3),
  };
  const cuts = [AT.firm + SIZES.firm / 2, AT.mine + SIZES.mine / 2].map((x) =>
    add(root, new BoxGeometry(0.03, 3.4, 0.03), ember, x, 0, FRONT + 0.14),
  );
  const glow = new PointLight('#ff7a35', 0, 5);
  glow.position.set(0.6, 0.4, 1.6);
  scene.add(glow);

  return {
    words,
    /** The glass runs along the bar from left to right (`sealed`, 0 to 1), and lifts off a piece (`off`, 0 to 1). */
    glass(sealed: number, off: Record<Key, number>) {
      const seam = mix(-TOTAL / 2 - 0.1, TOTAL / 2 + 0.1, sealed);
      for (const key of KEYS) {
        const { shell } = pieces[key];
        const length = SIZES[key];
        const fill = clamp((seam - (AT[key] - length / 2)) / length);
        const up = off[key];
        const s = Math.max(0.001, 1 - smooth((up - 0.45) / 0.55));
        shell.visible = fill > 0.002 && up < 0.995;
        shell.scale.set(Math.max(0.001, up > 0.4 ? fill * s : fill), s, s);
        shell.position.set(-length / 2 + (length * fill) / 2, up * 2.6, 0);
        shell.rotation.z = up * 0.25;
      }
    },
    /** How far the pieces have moved apart, 0 to 1. */
    part(apart: number, v: View) {
      const { firm, mine, back } = pieces;
      firm.group.position.set(AT.firm - apart * 0.42, 0, -apart * 0.25);
      firm.group.rotation.y = apart * 0.1;
      mine.group.position.set(AT.mine + apart * 0.02, apart * 0.1, apart * 1.05);
      mine.group.rotation.y = apart * 0.34 - (v.still ? 0 : Math.sin(v.t * 0.8) * 0.06 * apart);
      back.group.position.set(AT.back + apart * 0.4, 0, -apart * 0.35);
      back.group.rotation.y = -apart * 0.2;
    },
    /** Two glowing cuts fall through the bar. `t` is seconds since they started. */
    cut(t: number, v: View) {
      cuts.forEach((line, i) => {
        const k = clamp((t - i * 0.22) / 0.62);
        line.visible = !v.still && k > 0 && k < 1;
        line.scale.y = 0.25 + Math.sin(Math.PI * k);
        line.position.y = mix(2.8, -2.8, k);
      });
      glow.intensity = v.still ? 0 : 26 * Math.sin(Math.PI * clamp(t / 1.4));
    },
  };
}
