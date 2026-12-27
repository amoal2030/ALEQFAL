/**
 * Firestore read-reduction guards — AL EQFAL quota protection.
 * Source-level checks that the five read-saving patterns stay in place:
 * persistent local cache, limit/startAfter pagination, aggregation
 * counts for count-only reads. (Data bundles and budget alerts need a
 * server / paid billing and are intentionally not used.)
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const firebaseTs = readFileSync(new URL('../lib/firebase.ts', import.meta.url), 'utf8');
const authContext = readFileSync(new URL('../context/AuthContext.tsx', import.meta.url), 'utf8');
const auditView = readFileSync(
  new URL('../components/manager/AuditLogsView.tsx', import.meta.url),
  'utf8'
);

let passed = 0;
function runTest(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

runTest('offline persistence: persistent local cache with multi-tab manager', () => {
  assert.match(firebaseTs, /persistentLocalCache\(\{ tabManager: persistentMultipleTabManager\(\) \}\)/);
});

runTest('audit logs paginate with startAfter cursor instead of a bigger limit', () => {
  assert.match(authContext, /startAfter\(cursor\)/);
  assert.match(authContext, /loadMoreAuditLogs/);
  assert.match(auditView, /loadMoreAuditLogs/);
  assert.match(auditView, /auditLogsHasMore/);
});

runTest('count-only reads use server aggregation with document fallback', () => {
  assert.match(authContext, /getCountFromServer\(q\)/);
  assert.match(authContext, /countFromServerOrDocs\(query\(collection\(db, 'purchases'\)/);
  assert.match(authContext, /countFromServerOrDocs\(query\(collection\(db, 'attachments'\)/);
  assert.match(authContext, /const matchedCount = await countFromServerOrDocs\(qBuilder\(\)\)/);
});

runTest('live listeners stay windowed/bounded (closings 30 days, notifications page)', () => {
  assert.match(authContext, /where\('date', '>=', cutoff\)/);
  assert.match(authContext, /limit\(tenantNotifLimit\)/);
  assert.match(authContext, /limit\(saNotifLimit\)/);
});

console.log(`firestoreReads: ${passed}/4 passed`);
