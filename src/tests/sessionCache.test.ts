/**
 * Persistent list-cache tests — AL EQFAL quota protection.
 * Reopening the app within the TTL must reuse the cached purchase /
 * supplier lists instead of re-reading whole collections.
 */
import assert from 'node:assert/strict';

// Minimal localStorage stub (Node test runtime has none).
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  get length() {
    return store.size;
  },
  key: (i: number) => Array.from(store.keys())[i] ?? null,
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

const { getSessionCached, setSessionCached, invalidateSessionCache } = await import(
  '../services/sessionCache'
);

let passed = 0;
function runTest(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

runTest('cached list is returned within TTL', () => {
  setSessionCached('purchases:report:org1:all', [{ id: 'p1' }]);
  assert.deepEqual(getSessionCached('purchases:report:org1:all', 60_000), [{ id: 'p1' }]);
});

runTest('entry persists to localStorage for app reopen', () => {
  const raw = store.get('aleqfal:list-cache:purchases:report:org1:all');
  assert.ok(raw);
  assert.deepEqual(JSON.parse(raw).data, [{ id: 'p1' }]);
});

runTest('expired entry is dropped from memory and storage', () => {
  setSessionCached('suppliers:report:org1', [{ id: 's1' }]);
  assert.equal(getSessionCached('suppliers:report:org1', -1), null);
  assert.equal(store.has('aleqfal:list-cache:suppliers:report:org1'), false);
});

runTest('invalidate by prefix clears memory and storage', () => {
  setSessionCached('purchases:recent:org1:manager:8', [{ id: 'p2' }]);
  invalidateSessionCache('purchases:');
  assert.equal(getSessionCached('purchases:report:org1:all', 60_000), null);
  assert.equal(getSessionCached('purchases:recent:org1:manager:8', 60_000), null);
  assert.equal(store.size, 0);
});

console.log(`sessionCache: ${passed}/4 passed`);
