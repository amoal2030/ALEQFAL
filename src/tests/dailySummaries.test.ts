/**
 * Daily Summaries Test Suite — AL EQFAL
 * Summary id/build, merge-over-closings fallback semantics.
 */
import assert from 'node:assert/strict';
import {
  buildDailySummary,
  dailySummaryId,
  mergeClosingsWithSummaries,
  summaryToClosingRow,
} from '../utils/dailySummaries';
import type { ShiftClosing } from '../types';

let passed = 0;
let failed = 0;
function runTest(name: string, fn: () => void) {
  try { fn(); passed += 1; console.log(`  ✓ ${name}`); }
  catch (err) { failed += 1; console.error(`  ✗ ${name}`); console.error(err); }
}

const closing = (over: Partial<ShiftClosing>): ShiftClosing => ({
  id: 'c1', orgId: 'org1', branchId: 'b1', branchName: 'فرع أ',
  employeeId: 'e1', employeeName: 'موظف', date: '2026-12-20',
  period: 'morning', cashSales: 100, cardSales: 50, totalSales: 150,
  expenses: 10, remainingInBox: 90, netPeriod: 140, status: 'approved',
  attachmentIds: ['a1'], createdAt: '', updatedAt: '', ...over,
}) as ShiftClosing;

runTest('deterministic id per org+branch+date+shift', () => {
  assert.equal(
    dailySummaryId({ orgId: 'org1', branchId: 'b1', date: '2026-12-20', period: 'evening' }),
    'ds_org1_b1_2026-12-20_evening'
  );
});

runTest('build carries totals and closing link', () => {
  const s = buildDailySummary(closing({}), '2026-12-28T00:00:00.000Z');
  assert.equal(s.closingId, 'c1');
  assert.equal(s.totalSales, 150);
  assert.equal(s.netPeriod, 140);
  assert.equal(s.closingsCount, 1);
  assert.equal(s.status, 'approved');
});

runTest('summary row is an approved closing-shaped row', () => {
  const row = summaryToClosingRow(buildDailySummary(closing({}), 't'));
  assert.equal(row.id, 'c1');
  assert.equal(row.status, 'approved');
  assert.deepEqual(row.attachmentIds, []);
});

runTest('merge: summary wins over same closing, keeps attachments', () => {
  const old = closing({});
  const corrected = buildDailySummary(
    closing({ cashSales: 200, totalSales: 250, netPeriod: 240 }), 't2'
  );
  const merged = mergeClosingsWithSummaries([old], [corrected]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].totalSales, 250);
  assert.deepEqual(merged[0].attachmentIds, ['a1']);
});

runTest('merge: summary for unloaded older closing is added', () => {
  const merged = mergeClosingsWithSummaries(
    [closing({})],
    [buildDailySummary(closing({ id: 'c0', date: '2026-01-05' }), 't')]
  );
  assert.equal(merged.length, 2);
});

runTest('merge: no summaries falls back to closings unchanged', () => {
  const list = [closing({})];
  assert.equal(mergeClosingsWithSummaries(list, []), list);
});

runTest('merge: closing without summary is never dropped', () => {
  const merged = mergeClosingsWithSummaries(
    [closing({}), closing({ id: 'c2', period: 'evening' })],
    [buildDailySummary(closing({}), 't')]
  );
  assert.equal(merged.length, 2);
  assert.ok(merged.some((c) => c.id === 'c2'));
});

console.log(`\ndailySummaries: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
