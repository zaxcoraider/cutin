import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

/** Hands data to the browser and gets it back unchanged: serverless functions remember nothing between requests. */
export function signedNotes(seed: Buffer) {
  const key = Buffer.from(hkdfSync('sha256', seed, '', 'cutin:v1:demo-run', 32));
  const mac = (kind: string, text: string) => createHmac('sha256', key).update(`${kind}|${text}`).digest('base64url');
  return {
    write: (kind: string, data: unknown) => {
      const text = Buffer.from(JSON.stringify(data)).toString('base64url');
      return `${text}.${mac(kind, text)}`;
    },
    /** Null when it is not exactly what this server wrote. */
    read: (kind: string, note: unknown): unknown => {
      if (typeof note !== 'string') return null;
      const parts = note.split('.');
      if (parts.length !== 2) return null;
      const [text, given] = parts;
      const [a, b] = [Buffer.from(given), Buffer.from(mac(kind, text))];
      if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
      return JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
    },
  };
}
