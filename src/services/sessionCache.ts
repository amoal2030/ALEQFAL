/**
 * Cache for expensive Firestore list reads (purchases / suppliers).
 * Entries expire after a short TTL and are invalidated explicitly on
 * mutations, so tab remounts within the TTL do not re-read whole
 * collections (daily read quota protection).
 *
 * Entries also persist in localStorage so closing and reopening the
 * app within the TTL does not re-read the full purchase history —
 * repeated evening reopenings were a major quota spender. The same
 * data already lives in Firestore's persistent on-device cache.
 * Storage failures (quota/private mode) silently keep memory-only.
 */
interface CacheEntry {
  at: number;
  data: unknown;
}

const cache = new Map<string, CacheEntry>();
const STORAGE_PREFIX = 'aleqfal:list-cache:';

function readStored(key: string): CacheEntry | null {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEntry;
    if (typeof parsed?.at !== 'number' || !('data' in parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function getSessionCached<T>(key: string, ttlMs: number): T | null {
  let entry = cache.get(key);
  if (!entry) {
    entry = readStored(key) ?? undefined;
    if (entry) cache.set(key, entry);
  }
  if (!entry) return null;
  if (Date.now() - entry.at > ttlMs) {
    cache.delete(key);
    try {
      localStorage.removeItem(STORAGE_PREFIX + key);
    } catch {
      // ignore
    }
    return null;
  }
  return entry.data as T;
}

export function setSessionCached(key: string, data: unknown): void {
  const entry: CacheEntry = { at: Date.now(), data };
  cache.set(key, entry);
  try {
    localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(entry));
  } catch {
    // Too large for localStorage: memory cache still applies.
  }
}

/** Drop every entry whose key starts with the given prefix. */
export function invalidateSessionCache(prefix: string): void {
  for (const key of Array.from(cache.keys())) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
  try {
    for (let i = localStorage.length - 1; i >= 0; i -= 1) {
      const storageKey = localStorage.key(i);
      if (storageKey?.startsWith(STORAGE_PREFIX + prefix)) {
        localStorage.removeItem(storageKey);
      }
    }
  } catch {
    // ignore
  }
}
