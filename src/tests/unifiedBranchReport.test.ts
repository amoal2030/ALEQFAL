/**
 * Unified Branch Report Test Suite — AL EQFAL
 * Verifies day+branch grouping of shift closings with purchase invoices:
 * purchases counted once per day, purchase-only days kept, halala totals.
 */
import assert from 'node:assert/strict';
import { buildUnifiedBranchReport } from '../utils/unifiedBranchReport';
import type { Purchase, ShiftClosing } from '../types';

let passed = 0;
let failed = 0;

function runTest(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ✗ ${name}`);
    console.error(err);
  }
}

const closing = (over: Partial<ShiftClosing>): ShiftClosing =>
  ({
    id: 'c1',
    orgId: 'org1',
    branchId: 'b1',
    branchName: 'فرع أ',
    employeeId: 'e1',
    employeeName: 'موظف',
    date: '2026-12-20',
    period: 'morning',
    cashSales: 0,
    cardSales: 0,
    totalSales: 0,
    expenses: 0,
    remainingInBox: 0,
    netPeriod: 0,
    status: 'approved',
    attachmentIds: [],
    createdAt: '',
    updatedAt: '',
    ...over,
  }) as ShiftClosing;

const purchase = (over: Partial<Purchase>): Purchase =>
  ({
    id: 'p1',
    orgId: 'org1',
    branchId: 'b1',
    branchName: 'فرع أ',
    supplierId: 's1',
    date: '2026-12-20',
    amount: 0,
    totalAmount: 0,
    paymentMethod: 'cash',
    createdBy: 'e1',
    createdByRole: 'manager',
    createdAt: '',
    updatedAt: '',
    ...over,
  }) as Purchase;

runTest('two shifts same day+branch merge, purchases counted once', () => {
  const report = buildUnifiedBranchReport(
    [
      closing({ id: 'c1', period: 'morning', cashSales: 100.1, cardSales: 50 }),
      closing({ id: 'c2', period: 'evening', cashSales: 200, cardSales: 25.25 }),
    ],
    [
      purchase({ id: 'p1', totalAmount: 60.5 }),
      purchase({ id: 'p2', totalAmount: 39.5 }),
    ]
  );
  assert.equal(report.rows.length, 1);
  const row = report.rows[0];
  assert.deepEqual(row.periods, ['morning', 'evening']);
  assert.equal(row.closingsCount, 2);
  assert.equal(row.purchasesCount, 2);
  assert.equal(row.cashSales, 300.1);
  assert.equal(row.cardSales, 75.25);
  assert.equal(row.totalSales, 375.35);
  assert.equal(row.purchasesTotal, 100);
  assert.equal(row.net, 275.35);
  assert.equal(report.totals.net, 275.35);
});

runTest('purchase-only day appears with zero sales and negative net', () => {
  const report = buildUnifiedBranchReport(
    [],
    [purchase({ id: 'p1', date: '2026-12-19', totalAmount: 80 })]
  );
  assert.equal(report.rows.length, 1);
  assert.equal(report.rows[0].closingsCount, 0);
  assert.deepEqual(report.rows[0].periods, []);
  assert.equal(report.rows[0].net, -80);
});

runTest('branches and dates stay separate, newest date first', () => {
  const report = buildUnifiedBranchReport(
    [
      closing({ id: 'c1', date: '2026-12-19', cashSales: 10 }),
      closing({
        id: 'c2',
        date: '2026-12-20',
        branchId: 'b2',
        branchName: 'فرع ب',
        cashSales: 20,
      }),
      closing({ id: 'c3', date: '2026-12-20', cashSales: 30 }),
    ],
    [purchase({ id: 'p1', branchId: 'b2', branchName: 'فرع ب', totalAmount: 5 })]
  );
  assert.equal(report.rows.length, 3);
  assert.equal(report.rows[0].date, '2026-12-20');
  assert.equal(report.rows[2].date, '2026-12-19');
  const branchB = report.rows.find((r) => r.branchId === 'b2');
  assert.equal(branchB?.purchasesTotal, 5);
  assert.equal(branchB?.net, 15);
  assert.equal(report.totals.totalSales, 60);
  assert.equal(report.totals.purchasesTotal, 5);
  assert.equal(report.totals.net, 55);
});

runTest('empty input gives zero totals', () => {
  const report = buildUnifiedBranchReport([], []);
  assert.equal(report.rows.length, 0);
  assert.equal(report.totals.net, 0);
});

console.log(`\nunifiedBranchReport: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
