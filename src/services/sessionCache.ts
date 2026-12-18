/**
 * Tiny in-memory session cache for expensive Firestore list reads
 * (purchases / suppliers). Entries expire after a short TTL and are
 * invalidated explicitly on mutations, so tab remounts within the TTL
 * do not re-read whole collections (daily read quota protection).
 */
interface CacheEntry {
  at: number;
  data: unknown;
}

const cache = new Map<string, CacheEntry>();

export function getSessionCached<T>(key: string, ttlMs: number): T | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > ttlMs) {
    cache.delete(key);
    return null;
  }
  return entry.data as T;
}

export function setSessionCached(key: string, data: unknown): void {
  cache.set(key, { at: Date.now(), data });
}

/** Drop every entry whose key starts with the given prefix. */
export function invalidateSessionCache(prefix: string): void {
  for (const key of Array.from(cache.keys())) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
}
