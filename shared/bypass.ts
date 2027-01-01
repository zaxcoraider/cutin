/** What a direct call on purpose showed. Only the browser's own report proves that its security rule stopped it. */
export type Bypass = 'blocked' | 'got out' | 'no result';
export async function tryDirect(
  call: () => Promise<unknown>,
  /** Tells about every refusal by the browser's security rule. Returns a function that stops listening. */
  watch: (refused: (url: string) => void) => () => void,
  url: string,
  wait: () => Promise<unknown>,
): Promise<Bypass> {
  const refusals: string[] = [];
  const { origin } = new URL(url);
  const stop = watch((refused) => {
    refusals.push(refused);
  });
  try {
    await call();
    return 'got out';
  } catch {
    await wait(); // the browser reports a moment later
    // A network that is down fails as well. That proves nothing, so it must not be called a success.
    return refusals.some((refused) => refused.startsWith(origin)) ? 'blocked' : 'no result';
  } finally {
    stop();
  }
}
