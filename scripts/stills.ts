/// <reference lib="dom" />
// Draws the still images for visitors without 3D, and the share image, from the same 3D objects as the website.
//   node scripts/stills.ts [path to Chrome]
import { mkdirSync, writeFileSync } from 'node:fs';

import { chromium } from 'playwright';
import { createServer } from 'vite';

type World = Pick<typeof import('../web/src/world/home.js'), 'startHome'>;
const OUT = new URL('../web/public/', import.meta.url);
const server = await createServer({ root: new URL('../web', import.meta.url).pathname, server: { port: 4199 } });
await server.listen();
const browser = await chromium.launch({
  executablePath: process.argv[2],
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'],
});
/** Name, object, width, height, and which box is open. */
const SHOTS: [string, string, number, number, (0 | 1)?][] = [
  ['hero', 'hero', 760, 700],
  ['seal', 'seal', 320, 290],
  ['match', 'match', 320, 290],
  ['split', 'split', 320, 290],
  ['route', 'route', 320, 290],
  ['boxes', 'boxes', 900, 520],
  ['boxes-left', 'boxes', 900, 520, 0],
  ['boxes-right', 'boxes', 900, 520, 1],
  ['end', 'end', 600, 460],
  ['share', 'hero', 1200, 630],
];
mkdirSync(new URL('still/', OUT), { recursive: true });
for (const [name, id, width, height, win] of SHOTS) {
  const isShare = name === 'share';
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: 2,
    reducedMotion: 'reduce', // one calm pose
  });
  await page.goto('http://localhost:4199/proof'); // any page with our fonts
  await page.evaluate(
    async ({ id, win, isShare, code }) => {
      document.body.innerHTML = `<canvas></canvas><div data-3d="${id}"></div>`;
      const sheet = new CSSStyleSheet();
      const back = isShare ? 'radial-gradient(closest-side, #1c5a41b0, transparent), #070d0a' : 'none';
      sheet.replaceSync(`html, body { background: ${back} !important; height: 100%; overflow: hidden }
        canvas, div { position: fixed; inset: 0; width: 100%; height: 100%; margin: 0 }
        ${isShare ? 'div { inset: -18%; width: 136%; height: 136% }' : ''}`);
      document.adoptedStyleSheets = [sheet];
      const canvas = document.querySelector('canvas');
      const { startHome } = (await import(code)) as World;
      if (!canvas) throw new Error('No canvas');
      const world = await startHome(canvas, document.body, () => undefined);
      if (win !== undefined) world.open(win);
      await new Promise((r) => setTimeout(r, 400));
    },
    { id, win, isShare, code: '/src/world/home.ts' },
  );
  const png = await page.screenshot({ omitBackground: !isShare });
  // Drawn at double size. The share image is made smaller here, which smooths its edges.
  const file = await page.evaluate(
    async ({ data, isShare }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = isShare ? 1200 : image.width;
      canvas.height = isShare ? 630 : image.height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('No 2D canvas');
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL(isShare ? 'image/png' : 'image/webp', 0.86).split(',')[1];
    },
    { data: png.toString('base64'), isShare },
  );
  writeFileSync(new URL(isShare ? 'share.png' : `still/${name}.webp`, OUT), Buffer.from(file, 'base64'));
  console.log(name);
  await page.close();
}
await browser.close();
await server.close();
