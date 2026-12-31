import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

type Hosting = { headers: { headers: { key: string; value: string }[] }[] };
// The local preview sends the same security headers as the real host, so a blocked file is noticed here first.
const hosting = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')) as Hosting;
const headers = Object.fromEntries(
  hosting.headers[0].headers.map(({ key, value }) => [key, value.replace('; upgrade-insecure-requests', '')]),
);

const api = `http://127.0.0.1:${process.env.API_PORT ?? '8788'}`;

export default defineConfig({
  appType: 'mpa', // unknown addresses give a 404 instead of the home page
  plugins: [react()],
  // /api goes to scripts/demo-local.ts: the server's own code on a simulated network.
  server: { fs: { allow: ['..'] }, proxy: { '/api': api } },
  preview: { headers, proxy: { '/api': api } },
  build: {
    assetsInlineLimit: 0, // the security policy allows files from our own site only, not data: links
    rolldownOptions: {
      input: ['index.html', 'demo.html', 'proof.html', 'introduce.html', 'client.html', 'firm.html'].map(
        (f) => new URL(f, import.meta.url).pathname,
      ),
    },
  },
});
