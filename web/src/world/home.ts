// The home page's objects. Each one is drawn into the element with the matching data-3d name.
import {
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  MeshBasicMaterial,
  PointLight,
  Shape,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

import { payment } from './slice.js';
import { type Build, add, bar, clamp, ease, engrave, fontReady, lean, makeStage, mix, smooth, span } from './stage.js';

/** Gold, sealed, cut, and only your slice opens. Then it starts again. */
const hero: Build = (root, scene, materials) => {
  const p = payment(root, scene, materials);
  p.words.firm.set('Harbor Studio');
  p.words.mine.set('$400');
  return (v) => {
    const t = v.still ? 8 : v.t % 13;
    const end = span(t, 11.9, 12.8);
    p.glass(span(t, 1.5, 2.9), { firm: end, mine: span(t, 6, 7.2), back: end });
    p.part(span(t, 5, 6.3) * (1 - span(t, 11.3, 12.6)), v);
    p.cut(t - 4, v);
    lean(v, 0.3, -0.42);
    root.position.y = v.still ? 0 : Math.sin(v.t * 0.9) * 0.05;
  };
};

/** A name plate and its lid. */
const seal: Build = (root, _, { gold, glass }) => {
  const plate = add(root, new RoundedBoxGeometry(2.3, 1.3, 0.3, 6, 0.12), gold);
  const { mesh } = engrave(plate, 'Name', 1.9, 0.9, 0.5);
  mesh.rotation.x = 0;
  mesh.position.z = 0.156;
  const lid = add(root, new RoundedBoxGeometry(2.42, 1.42, 0.2, 6, 0.1), glass, 0, 0, 0.27);
  return (v) => {
    const t = v.still ? 2.1 : v.t % 6;
    const k = span(t, 0.6, 1.9) - span(t, 4.2, 5.5);
    lid.position.set(v.still ? 0.8 : mix(1.25, 0, k), mix(0.62, 0, k), mix(0.9, 0.24, k));
    lid.rotation.set(0, mix(-0.7, 0, k), mix(0.3, 0, k));
    lean(v, 0.22, -0.5);
  };
};

/** Two sealed cubes meet. Their seam lights only when they are the same. */
const match: Build = (root, scene, { glass }) => {
  const cube = new RoundedBoxGeometry(1.15, 1.15, 1.15, 6, 0.16);
  const a = add(root, cube, glass);
  const b = add(root, cube, glass);
  const shine = new MeshBasicMaterial({ color: '#ffc14d', toneMapped: false, transparent: true });
  const ring = add(root, new TorusGeometry(0.62, 0.035, 16, 72), shine);
  ring.rotation.y = Math.PI / 2;
  const light = new PointLight('#ffb640', 0, 4);
  light.position.set(0, 0.2, 1.1);
  scene.add(light);
  return (v) => {
    const t = v.still ? 2.4 : v.t % 5.5;
    const k = span(t, 0.5, 1.7) - span(t, 3.9, 5.1);
    const hit = span(t, 1.6, 2) - span(t, 3.5, 3.9);
    const x = mix(1.12, 0.63, k);
    a.position.x = -x;
    b.position.x = x;
    a.rotation.x = (1 - k) * 0.5;
    b.rotation.x = -(1 - k) * 0.5;
    shine.opacity = hit;
    ring.visible = hit > 0.01;
    ring.scale.setScalar(mix(0.9, 1.22, hit));
    light.intensity = hit * 14;
    lean(v, 0.3, -0.55);
  };
};

/** One coin, three shares. */
const split: Build = (root, _, { gold, glass }) => {
  const wedge = (from: number, size: number) => {
    const s = new Shape();
    s.moveTo(0, 0);
    s.absarc(0, 0, 1.22, from, from + size, false);
    s.closePath();
    const shape = new ExtrudeGeometry(s, {
      depth: 0.3,
      bevelEnabled: true,
      bevelThickness: 0.05,
      bevelSize: 0.05,
      bevelOffset: -0.05,
      bevelSegments: 5,
      curveSegments: 64,
    });
    shape.translate(0, 0, -0.15);
    return shape;
  };
  const shares = [
    { from: 1.05, size: 3.95, material: glass },
    { from: 5, size: 1.5, material: gold },
    { from: 0.215, size: 0.835, material: glass },
  ].map(({ from, size, material }) => ({
    mesh: add(root, wedge(from, size), material),
    angle: from + size / 2,
    lift: material === gold ? 0.55 : 0,
  }));
  return (v) => {
    const t = v.still ? 2.6 : v.t % 6;
    const k = span(t, 0.7, 1.8) - span(t, 4.4, 5.5);
    for (const { mesh, angle, lift } of shares)
      mesh.position.set(Math.cos(angle) * 0.2 * k, Math.sin(angle) * 0.2 * k, lift * k);
    lean(v, -0.5, -0.45);
    root.rotation.z = v.still ? 0 : Math.sin(v.t * 0.4) * 0.12;
  };
};

/** Nym: the ball takes another way through the crowd each time. */
const route: Build = (root, _, { gold, glass, steel }) => {
  const column = (x: number, z: number, heights: number[]) => heights.map((y) => new Vector3(x, y, z));
  const spots = [
    column(-1.25, 0, [0]),
    column(-0.42, 0.35, [-0.85, 0, 0.85]),
    column(0.42, -0.35, [-0.85, 0, 0.85]),
    column(1.25, 0, [0]),
  ];
  const node = new SphereGeometry(0.2, 32, 24);
  for (const { x, y, z } of spots.flat()) add(root, node, glass, x, y, z);
  const up = new Vector3(0, 1, 0);
  for (const [i, from] of spots.slice(0, -1).entries())
    for (const a of from)
      for (const b of spots[i + 1]) {
        const way = b.clone().sub(a);
        const length = way.length();
        const { x, y, z } = a.clone().lerp(b, 0.5);
        const rod = add(root, new CylinderGeometry(0.014, 0.014, length, 8), steel, x, y, z);
        rod.quaternion.setFromUnitVectors(up, way.divideScalar(length));
      }
  const ball = add(root, new SphereGeometry(0.25, 40, 28), gold);
  const any = () => Math.floor(Math.random() * 3);
  let trip = 0;
  let way = [0, 1, 2, 0];
  return (v) => {
    const time = 3.4;
    const now = Math.floor(v.t / time);
    if (now !== trip && !v.still) {
      trip = now;
      way = [0, any(), any(), 0];
    }
    const q = v.still ? 1.4 : ((v.t % time) / time) * 3.35;
    const i = Math.min(2, Math.floor(q));
    const k = smooth(clamp(q - i));
    ball.position.lerpVectors(spots[i][way[i]], spots[i + 1][way[i + 1]], k);
    ball.position.z += Math.sin(Math.PI * k) * 0.3;
    lean(v, 0.24, -0.5);
  };
};

/** Your slice, alone. */
const last: Build = (root, _, { gold }) => {
  const g = new Group();
  root.add(g);
  add(g, bar(1.5), gold);
  engrave(g, 'Your cut', 1.36, 0.6, 0.3);
  return (v) => {
    g.rotation.set(0.28 + v.hy * 0.14, v.still ? -0.4 : Math.sin(v.t * 0.45) * 0.6 - 0.15, 0);
  };
};

export type HomeWorld = {
  /** The introducer's share, from 0 to 1. */
  fee: (share: number) => void;
  /** Opens both boxes. `win` is the one with the money. */
  open: (win: 0 | 1) => void;
  close: () => void;
  stop: () => void;
};

export async function startHome(canvas: HTMLCanvasElement, page: HTMLElement, onLost: () => void): Promise<HomeWorld> {
  await fontReady();
  const stage = makeStage(canvas, { follow: true, onLost });
  const el = (name: string) => page.querySelector<HTMLElement>(`[data-3d=${name}]`);
  stage.view(el('hero'), 2.95, hero);
  stage.view(el('seal'), 1.85, seal);
  stage.view(el('match'), 1.85, match);
  stage.view(el('split'), 1.6, split);
  stage.view(el('route'), 1.75, route);

  // Set the fee: the slice is drawn to scale.
  const share = { now: 0.04, goal: 0.04 };
  stage.view(el('fee'), 3.15, (root, _, { gold, glass }) => {
    const length = 5.4;
    const unit = bar(1);
    const firm = add(root, unit, glass);
    const mine = add(root, unit, gold);
    const back = add(root, unit, glass);
    return (v, dt) => {
      share.now = v.still ? share.goal : ease(share.now, share.goal, dt, 9);
      const b = length * 0.01;
      const m = Math.max(0.02, length * share.now);
      const f = length - m - b;
      const gap = 0.16;
      firm.scale.x = f;
      mine.scale.x = m;
      back.scale.x = b;
      firm.position.x = -length / 2 + f / 2 - gap;
      mine.position.set(-length / 2 + f + m / 2, 0.16, 0.5);
      back.position.x = length / 2 - b / 2 + gap;
      lean(v, 0.34, -0.3, 0.7);
    };
  });

  // Pick a box.
  const game = { now: 0, goal: 0, win: 0 };
  stage.view(
    el('boxes'),
    2.9,
    (root, _, { gold, satin, glass }) => {
      const boxes = [-1.35, 1.35].map((x) => {
        const g = new Group();
        g.position.x = x;
        root.add(g);
        const wall = (w: number, h: number, d: number, at: [number, number, number]) =>
          add(g, new RoundedBoxGeometry(w, h, d, 4, 0.05), glass, ...at);
        wall(1.7, 0.12, 1.7, [0, -0.72, 0]);
        wall(1.7, 1.3, 0.12, [0, -0.05, 0.79]);
        wall(1.7, 1.3, 0.12, [0, -0.05, -0.79]);
        wall(0.12, 1.3, 1.5, [0.79, -0.05, 0]);
        wall(0.12, 1.3, 1.5, [-0.79, -0.05, 0]);
        const lid = add(g, new RoundedBoxGeometry(1.84, 0.26, 1.84, 5, 0.1), glass);
        const trim = add(g, new RoundedBoxGeometry(1.74, 0.035, 1.74, 3, 0.015), satin);
        const prize = add(g, bar(1), gold);
        prize.scale.set(1, 0.62, 0.62);
        return { g, lid, trim, prize };
      });
      return (v, dt) => {
        game.now = v.still ? game.goal : ease(game.now, game.goal, dt, 4.7);
        const k = game.now;
        boxes.forEach(({ g, lid, trim, prize }, i) => {
          lid.position.set(0, 0.72 + k * 0.85, -k * 0.75);
          lid.rotation.x = trim.rotation.x = -k * 0.55;
          trim.position.copy(lid.position);
          trim.position.y -= 0.14;
          prize.visible = i === game.win && k > 0.02;
          prize.position.y = mix(-0.2, 0.92, k);
          prize.rotation.y = v.still ? 0.35 : v.t * 0.7;
          g.position.y = v.still ? 0 : Math.sin(v.t * 0.9) * 0.04;
        });
        lean(v, 0.42, 0, 0.6);
      };
    },
    0.3,
  );
  stage.view(el('end'), 1.5, last);
  await stage.start();

  return {
    fee: (x) => {
      share.goal = x;
    },
    open: (win) => {
      game.win = win;
      game.goal = 1;
    },
    close: () => {
      game.goal = 0;
    },
    stop: stage.stop,
  };
}
