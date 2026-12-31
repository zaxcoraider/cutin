export type Limiter = (key: string, max: number, seconds: number, now: number) => boolean;

/**
 * Counts requests in memory. On serverless hosting every running copy has its own count and forgets it when it stops,
 * so this only slows abuse down. A public launch needs a shared counter or the host's own firewall limits as well.
 */
export function memoryLimiter(maxKeys = 10_000): Limiter {
  const seen = new Map<string, { count: number; resetAt: number }>();
  return (key, max, seconds, now) => {
    const entry = seen.get(key);
    if (entry && entry.resetAt > now) {
      entry.count++;
      return entry.count <= max;
    }
    if (seen.size >= maxKeys) for (const [k, v] of seen) if (v.resetAt <= now) seen.delete(k);
    if (seen.size >= maxKeys) return false; // full of active visitors: refuse instead of forgetting them
    seen.set(key, { count: 1, resetAt: now + seconds });
    return true;
  };
}
