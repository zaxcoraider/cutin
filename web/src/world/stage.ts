// The 3D stage: gold is money you can read, black glass is a seal. One canvas draws every object on a page.
// Nothing here uses the network: shapes, words and light are all made in the browser.
import {
  ACESFilmicToneMapping,
  BackSide,
  type BufferGeometry,
  CanvasTexture,
  ExtrudeGeometry,
  Group,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  type Object3D,
  PMREMGenerator,
  PerspectiveCamera,
  PlaneGeometry,
  SRGBColorSpace,
  Scene,
  Shape,
  SphereGeometry,
  WebGLRenderer,
} from 'three';

export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const mix = (a: number, b: number, k: number) => a + (b - a) * k;
export const smooth = (x: number) => {
  const k = clamp(x);
  return k * k * k * (k * (k * 6 - 15) + 10);
};
export const span = (t: number, a: number, b: number) => smooth((t - a) / (b - a));
/** Moves a value towards its goal at the same speed on fast and slow screens. */
export const ease = (now: number, goal: number, dt: number, speed: number) =>
  now + (goal - now) * (1 - Math.exp(-dt * speed));

const FONT = '"Bricolage Grotesque Variable", sans-serif';
const draw = (canvas: HTMLCanvasElement) => {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No 2D canvas');
  return context;
};

/** The studio everything reflects: a dark green room, big warm softboxes, one thin ember strip. */
function studio(gl: WebGLRenderer) {
  const room = new Scene();
  const box = (w: number, h: number, x: number, y: number, z: number, color: string, power: number) => {
    const material = new MeshBasicMaterial({ color });
    material.color.multiplyScalar(power);
    const light = new Mesh(new PlaneGeometry(w, h), material);
    light.position.set(x, y, z);
    light.lookAt(0, 0, 0);
    room.add(light);
  };
  // The walls: warm light overhead, a bright band at eye level, a dim floor.
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 256;
  const context = draw(canvas);
  const fade = context.createLinearGradient(0, 0, 0, 256);
  const walls: [number, string][] = [
    [0, '#fff3dc'],
    [0.22, '#b9a582'],
    [0.4, '#5f5742'],
    [0.5, '#8c7c5c'],
    [0.56, '#3a3a2c'],
    [0.75, '#15201a'],
    [1, '#4a3a1e'],
  ];
  for (const [at, color] of walls) fade.addColorStop(at, color);
  context.fillStyle = fade;
  context.fillRect(0, 0, 4, 256);
  const wall = new CanvasTexture(canvas);
  wall.colorSpace = SRGBColorSpace;
  const paint = new MeshBasicMaterial({ map: wall, side: BackSide });
  paint.color.multiplyScalar(1.25);
  room.add(new Mesh(new SphereGeometry(20, 48, 32), paint));
  box(14, 5, 0, 10, 4, '#fff4de', 6);
  box(2.4, 11, -10, 2, 5, '#fff6e8', 12);
  box(1.5, 12, 11, 1, 3, '#ffe9c6', 12);
  box(13, 2.6, 2, 3.6, 13, '#fff3dc', 3.4);
  box(6, 7, -6, -1, 13, '#ffe6b8', 1.5);
  box(12, 4.5, 4, -2.5, 12, '#ffe9bf', 2.3);
  box(1.2, 7, 7.5, 1, 11, '#ffffff', 7);
  box(9, 0.6, 2, -3.2, 12, '#ffb45e', 4);
  box(8, 3, 0, 4, -12, '#5fae8c', 2);
  const maker = new PMREMGenerator(gl);
  const light = maker.fromScene(room, 0.02).texture;
  maker.dispose();
  return light;
}

export const add = (
  parent: Object3D,
  shape: BufferGeometry,
  material: Material,
  x = 0,
  y = 0,
  z = 0,
): Mesh<BufferGeometry, Material> => {
  const mesh = new Mesh(shape, material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
};

// A gold bar is a soft trapezoid pulled along x.
const FOOT = 0.78;
const TOP = 0.56;
const TALL = 0.62;
/** Where the front of a bar is, at its foot. */
export const FRONT = FOOT;

export const bar = (length: number, grow = 0) => {
  const a = FOOT + grow;
  const b = TOP + grow;
  const h = TALL + grow;
  const r = 0.1;
  const s = new Shape();
  s.moveTo(-a + r, -h);
  s.lineTo(a - r, -h);
  s.quadraticCurveTo(a, -h, a - 0.02, -h + r);
  s.lineTo(b + 0.02, h - r);
  s.quadraticCurveTo(b, h, b - r, h);
  s.lineTo(-b + r, h);
  s.quadraticCurveTo(-b, h, -b - 0.02, h - r);
  s.lineTo(-a + 0.02, -h + r);
  s.quadraticCurveTo(-a, -h, -a + r, -h);
  const bevel = 0.045;
  const shape = new ExtrudeGeometry(s, {
    depth: length - bevel * 2,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 5,
    curveSegments: 10,
  });
  shape.translate(0, 0, -(length - bevel * 2) / 2);
  shape.rotateY(-Math.PI / 2);
  return shape;
};

/** Words pressed into the front of a bar. */
export function engrave(parent: Object3D, text: string, w: number, h: number, size: number) {
  const layer = () => {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * 420);
    canvas.height = Math.round(h * 420);
    const texture = new CanvasTexture(canvas);
    texture.anisotropy = 8;
    return { canvas, texture, context: draw(canvas) };
  };
  const color = layer();
  const depth = layer();
  color.texture.colorSpace = SRGBColorSpace;
  const mesh = new Mesh(
    new PlaneGeometry(w, h),
    new MeshStandardMaterial({
      map: color.texture,
      bumpMap: depth.texture,
      bumpScale: 5,
      metalness: 1,
      roughness: 0.24,
      transparent: true,
    }),
  );
  mesh.rotation.x = -Math.atan((FOOT - TOP) / (TALL * 2));
  mesh.position.z = (FOOT + TOP) / 2 + 0.006;
  parent.add(mesh);
  const write = ({ canvas, context, texture }: typeof color, words: string, back: string, ink: string) => {
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = back;
    context.fillRect(0, 0, canvas.width, canvas.height);
    const full = size * 420;
    context.font = `800 ${String(full)}px ${FONT}`;
    const fit = Math.min(1, (canvas.width * 0.94) / Math.max(1, context.measureText(words).width));
    context.font = `800 ${String(full * fit)}px ${FONT}`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = ink;
    context.fillText(words, canvas.width / 2, canvas.height / 2);
    texture.needsUpdate = true;
  };
  const set = (words: string) => {
    write(color, words, 'rgba(0,0,0,0)', '#4a2c02');
    write(depth, words, '#fff', '#000');
  };
  set(text);
  return { mesh, set };
}

const makeMaterials = () => ({
  gold: new MeshStandardMaterial({ color: '#ffc04a', metalness: 1, roughness: 0.21 }),
  satin: new MeshStandardMaterial({ color: '#e0a02e', metalness: 1, roughness: 0.38 }),
  glass: new MeshPhysicalMaterial({
    color: '#0f1715',
    metalness: 1,
    roughness: 0.15,
    clearcoat: 1,
    clearcoatRoughness: 0.05,
  }),
  steel: new MeshStandardMaterial({ color: '#59625d', metalness: 1, roughness: 0.34 }),
  ember: new MeshBasicMaterial({ color: '#ff6a2b', toneMapped: false }),
});
export type Materials = ReturnType<typeof makeMaterials>;

export type View = {
  root: Group;
  /** Seconds this object has been on screen. */
  t: number;
  /** The pointer, from -1 to 1, following softly. */
  hx: number;
  hy: number;
  /** The visitor asked for less motion: one calm pose. */
  still: boolean;
};
type Update = (v: View, dt: number) => void;
export type Build = (root: Group, scene: Scene, materials: Materials) => Update;

/** Turns an object towards the pointer. */
export const lean = (v: View, rx: number, ry: number, amount = 1) => {
  v.root.rotation.set(rx + v.hy * 0.16 * amount, ry + v.hx * 0.34 * amount, 0);
};

/** The engraved words need the font, so it is loaded before anything is built. */
export const fontReady = () => document.fonts.load(`800 60px ${FONT}`);

/**
 * Starts drawing on a canvas. Throws when the browser has no usable 3D.
 * `follow`: the canvas covers the window and moves along with the page.
 */
export function makeStage(
  canvas: HTMLCanvasElement,
  { follow = false, onLost }: { follow?: boolean; onLost: () => void },
) {
  const gl = new WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
    failIfMajorPerformanceCaveat: true, // without a graphics chip it would stutter: still images are better
  });
  gl.toneMapping = ACESFilmicToneMapping;
  gl.toneMappingExposure = 0.95;
  gl.setScissorTest(true);
  gl.setClearColor(0, 0);
  const environment = studio(gl);
  const materials = makeMaterials();

  type Shown = View & {
    el: HTMLElement;
    scene: Scene;
    cam: PerspectiveCamera;
    radius: number;
    y: number;
    update: Update;
  };
  const views: Shown[] = [];
  const view = (el: HTMLElement | null, radius: number, build: Build, y = 0): View | undefined => {
    if (!el) return undefined;
    const scene = new Scene();
    const root = new Group();
    scene.environment = environment;
    scene.environmentIntensity = 1.15;
    scene.add(root);
    const cam = new PerspectiveCamera(24, 1, 0.1, 80);
    const update = build(root, scene, materials);
    const made = { el, scene, cam, root, radius, y, t: 0, hx: 0, hy: 0, still: false, update };
    views.push(made);
    return made;
  };

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const hand = { x: 0, y: 0 };
  let raf = 0;
  let last = 0;
  let quality = Math.min(2, devicePixelRatio || 1);
  let slow = 0;
  let count = 0;
  let isDirty = false; // something is on the canvas
  let stopped = false;

  const size = () => {
    gl.setPixelRatio(quality);
    gl.setSize(canvas.clientWidth, canvas.clientHeight, false);
  };
  const frame = (now: number) => {
    raf = 0;
    const gap = last ? now - last : 16;
    const dt = Math.min(0.05, gap / 1000);
    last = now;
    // Moving the canvas with the page keeps the objects in place while a phone scrolls between two drawings.
    if (follow) canvas.style.transform = `translateY(${String(Math.max(0, scrollY))}px)`;
    const c = canvas.getBoundingClientRect();
    const visible = views
      .map((v) => ({ v, r: v.el.getBoundingClientRect() }))
      .filter(({ r }) => r.bottom > 0 && r.top < innerHeight && r.width > 0 && r.height > 0);
    if (isDirty) {
      gl.setScissor(0, 0, c.width, c.height);
      gl.clear();
    }
    isDirty = visible.length > 0;
    for (const { v, r } of visible) {
      v.still = calm.matches;
      v.t += dt;
      v.hx = v.still ? 0 : ease(v.hx, hand.x, dt, 4);
      v.hy = v.still ? 0 : ease(v.hy, hand.y, dt, 4);
      v.update(v, dt);
      const { cam, radius } = v;
      const aspect = r.width / r.height;
      const half = (cam.fov * Math.PI) / 360;
      const near = radius / Math.sin(Math.atan(Math.tan(half) * Math.min(1, aspect)));
      const d = near * (aspect > 1.5 ? Math.max(0.62, 1.5 / aspect + 0.05) : 1);
      cam.aspect = aspect;
      cam.position.set(0, d * 0.096, d);
      cam.lookAt(0, v.y, 0);
      cam.updateProjectionMatrix();
      const place = [r.left - c.left, c.bottom - r.bottom, r.width, r.height] as const;
      gl.setViewport(...place);
      gl.setScissor(...place);
      gl.render(v.scene, cam);
    }
    // A slow computer gets fewer pixels instead of fewer pictures.
    if (gap < 300 && visible.length > 0) {
      slow += gap;
      if (++count === 60) {
        if (slow / 60 > 26 && quality > 1) {
          quality = Math.max(1, quality - 0.5);
          size();
        }
        slow = count = 0;
      }
    }
    wake();
  };
  const wake = () => {
    if (document.hidden || stopped) last = 0;
    else raf ||= requestAnimationFrame(frame);
  };
  const point = (e: PointerEvent) => {
    hand.x = (e.clientX / innerWidth) * 2 - 1;
    hand.y = (e.clientY / innerHeight) * 2 - 1;
  };
  const resized = new ResizeObserver(size);

  const stop = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(raf);
    resized.disconnect();
    removeEventListener('pointermove', point);
    document.removeEventListener('visibilitychange', wake);
    canvas.removeEventListener('webglcontextlost', lost);
    gl.dispose();
    gl.forceContextLoss();
  };
  const lost = () => {
    stop();
    onLost();
  };
  canvas.addEventListener('webglcontextlost', lost);

  /** Prepares everything first, so the page does not stutter when an object scrolls into view. */
  const start = async () => {
    size();
    await Promise.all(views.map((v) => gl.compileAsync(v.scene, v.cam)));
    if (stopped) return;
    resized.observe(canvas);
    addEventListener('pointermove', point, { passive: true });
    document.addEventListener('visibilitychange', wake);
    wake();
  };
  return { view, start, stop };
}
