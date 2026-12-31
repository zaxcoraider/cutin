// What this browser remembers. Nothing here is sent anywhere.
const PREFIX = `cutin:v1:`;

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the caller knows what it saved
export function load<T>(key: string): T | undefined {
  try {
    const text = localStorage.getItem(PREFIX + key);
    return text === null ? undefined : (JSON.parse(text) as T);
  } catch {
    return undefined; // blocked or damaged storage counts as empty
  }
}
/** False when the browser refuses to store, for example in some private windows. */
export function save(key: string, value: unknown): boolean {
  try {
    if (value === undefined) localStorage.removeItem(PREFIX + key);
    else localStorage.setItem(PREFIX + key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
