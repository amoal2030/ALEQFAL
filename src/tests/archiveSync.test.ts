import assert from 'node:assert/strict';
import test from 'node:test';
import {
  archivedItemsMatchOriginal,
  isPurchaseArchiveCurrent,
  isPurchaseDetailsPurged,
  parseArchivedPurchaseItems,
  purchaseNeedsDetailsPresenceCheck,
  selectPurgeablePurchases,
} from '../services/archiveSyncService';
import {
  computePurchaseReport,
  DEFAULT_PURCHASE_REPORT_FILTERS,
  generatePurchaseReportExcel,
} from '../services/purchaseReportService';
import type { Purchase, PurchaseArchiveRecord } from '../types';

const purchase = {
  id: 'pur_1',
  orgId: 'org_1',
  branchId: 'br_1',
  supplierId: 'sup_1',
  invoiceNumber: 'INV-1',
  date: '2026-12-20',
  amount: 150,
  subtotalAmount: 150,
  totalAmount: 150,
  paymentMethod: 'cash',
  createdBy: 'u1',
  createdByRole: 'manager',
  createdAt: '2026-12-20T00:00:00.000Z',
  updatedAt: '2026-12-20T01:00:00.000Z',
} as Purchase;

const archive = {
  purchaseId: 'pur_1',
  orgId: 'org_1',
  branchId: 'br_1',
  yearMonth: '2026-12',
  archiveStatus: 'archived',
  driveExcelFileId: 'file_1',
  drivePayloadHash: 'a'.repeat(64),
  sourceUpdatedAt: '2026-12-20T01:00:00.000Z',
  updatedAt: '2026-12-20T02:00:00.000Z',
} as PurchaseArchiveRecord;

test('archive currency gate requires matching version, file and hash', () => {
  assert.equal(isPurchaseArchiveCurrent(purchase, archive), true);
  assert.equal(
    isPurchaseArchiveCurrent(purchase, { ...archive, sourceUpdatedAt: '2026-12-19T01:00:00.000Z' }),
    false
  );
  assert.equal(isPurchaseArchiveCurrent(purchase, { ...archive, drivePayloadHash: undefined }), false);
  assert.equal(isPurchaseArchiveCurrent(purchase, null), false);
});

test('archived Excel items parse back and match the originals', async () => {
  const items = [
    { id: 'item_0', name: 'طماطم', quantity: 2, unitPrice: 50, total: 100 },
    { id: 'item_1', name: 'بصل', quantity: 1, unitPrice: 50, total: 50 },
  ];
  const report = computePurchaseReport({
    purchases: [purchase],
    branches: [{ id: 'br_1', orgId: 'org_1', name: 'فرع' } as any],
    suppliers: [],
    filters: DEFAULT_PURCHASE_REPORT_FILTERS,
    itemsByPurchaseId: { pur_1: items },
  });
  const { bytes } = await generatePurchaseReportExcel({ report });
  const parsed = await parseArchivedPurchaseItems(bytes);
  assert.equal(parsed.length, 2);
  assert.equal(archivedItemsMatchOriginal(items, parsed), true);
  assert.equal(
    archivedItemsMatchOriginal(items, [{ ...parsed[0], total: 99 }, parsed[1]]),
    false
  );
  assert.equal(archivedItemsMatchOriginal(items, parsed.slice(0, 1)), false);
});

test('itemless invoice archive parses to no items', async () => {
  const report = computePurchaseReport({
    purchases: [purchase],
    branches: [{ id: 'br_1', orgId: 'org_1', name: 'فرع' } as any],
    suppliers: [],
    filters: DEFAULT_PURCHASE_REPORT_FILTERS,
    itemsByPurchaseId: { pur_1: [] },
  });
  const { bytes } = await generatePurchaseReportExcel({ report });
  assert.deepEqual(await parseArchivedPurchaseItems(bytes), []);
});

test('manager report totals from Drive-synced items match the original report', async () => {
  const items = [
    { id: 'item_0', name: 'طماطم', quantity: 2, unitPrice: 50, total: 100 },
    { id: 'item_1', name: 'بصل', quantity: 1, unitPrice: 50, total: 50 },
  ];
  const branches = [{ id: 'br_1', orgId: 'org_1', name: 'فرع' } as any];
  const original = computePurchaseReport({
    purchases: [purchase], branches, suppliers: [],
    filters: DEFAULT_PURCHASE_REPORT_FILTERS,
    itemsByPurchaseId: { pur_1: items },
  });
  const { bytes } = await generatePurchaseReportExcel({ report: original });
  const synced = await parseArchivedPurchaseItems(bytes);
  // After purge the summary doc remains and items come from Drive.
  const fromArchive = computePurchaseReport({
    purchases: [{ ...purchase, items: [] }], branches, suppliers: [],
    filters: DEFAULT_PURCHASE_REPORT_FILTERS,
    itemsByPurchaseId: { pur_1: synced },
  });
  assert.equal(fromArchive.summary.totalAmount, original.summary.totalAmount);
  assert.equal(fromArchive.summary.invoiceCount, original.summary.invoiceCount);
  assert.deepEqual(
    fromArchive.invoices[0].items.map((i) => [i.name, i.quantity, i.total]),
    original.invoices[0].items.map((i) => [i.name, i.quantity, i.total])
  );
});

test('bulk purge verifies each invoice, skips failures with reasons, and can stop', async () => {
  const { purgeArchivedPurchasesBulk, summarizeBulkPurgeSkips } = await import(
    '../services/archiveSyncService'
  );
  const progress: number[] = [];
  const outcome = await purgeArchivedPurchasesBulk(
    ['a', 'b', 'c', 'd'],
    async (id) => {
      if (id === 'b') throw new Error('بصمة ملف Drive لا تطابق؛ لم يُحذف شيء.');
      if (id === 'd') throw new Error('لا توجد أصناف في قاعدة البيانات لحذفها؛ التفاصيل مؤرشفة أصلًا.');
      return { deletedItems: id === 'a' ? 3 : 1 };
    },
    { onProgress: (done) => progress.push(done) }
  );
  assert.deepEqual(outcome.succeeded, [
    { purchaseId: 'a', deletedItems: 3 },
    { purchaseId: 'c', deletedItems: 1 },
  ]);
  assert.equal(outcome.skipped.length, 2);
  assert.equal(outcome.stopped, false);
  assert.deepEqual(progress, [1, 2, 3, 4]);
  assert.deepEqual(summarizeBulkPurgeSkips(outcome.skipped), [
    { reason: 'بصمة ملف Drive لا تطابق؛ لم يُحذف شيء.', count: 1 },
    { reason: 'لا توجد أصناف في قاعدة البيانات لحذفها؛ التفاصيل مؤرشفة أصلًا.', count: 1 },
  ]);

  let calls = 0;
  const stopped = await purgeArchivedPurchasesBulk(
    ['a', 'b', 'c'],
    async () => {
      calls += 1;
      return { deletedItems: 1 };
    },
    { shouldStop: () => calls >= 1 }
  );
  assert.equal(stopped.stopped, true);
  assert.equal(stopped.succeeded.length, 1);
  assert.equal(calls, 1);
});

test('purgeable count excludes already-purged invoices', () => {
  const mk = (id: string, items?: Purchase['items']) =>
    ({ ...purchase, id, ...(items !== undefined ? { items } : {}) }) as Purchase;
  const arch = (id: string) =>
    ({ ...archive, purchaseId: id }) as PurchaseArchiveRecord;
  const purchases = [
    mk('still_there'), // subcollection items, presence checked true
    mk('purged_before_marker'), // subcollection empty, presence false
    mk('purged_with_marker', []), // items: [] marker
    mk('inline_legacy', [
      { id: 'item_0', name: 'طماطم', quantity: 1, unitPrice: 150, total: 150 },
    ]),
    mk('unchecked'), // presence unknown yet
    mk('not_archived'),
  ];
  const archiveMap = new Map(
    purchases
      .filter((p) => p.id !== 'not_archived')
      .map((p) => [p.id, arch(p.id)])
  );
  const presence = { still_there: true, purged_before_marker: false };

  assert.deepEqual(
    selectPurgeablePurchases(purchases, archiveMap, presence).map((p) => p.id),
    ['still_there', 'inline_legacy']
  );
  assert.equal(isPurchaseDetailsPurged(mk('x', [])), true);
  assert.equal(isPurchaseDetailsPurged(mk('x')), false);
  assert.equal(
    purchaseNeedsDetailsPresenceCheck(mk('unchecked'), arch('unchecked')),
    true
  );
  assert.equal(
    purchaseNeedsDetailsPresenceCheck(mk('x', []), arch('x')),
    false
  );
});

test('hollow archive (items read failed at archival) mismatches originals', async () => {
  // Archiving while the items subcollection read failed produced an
  // Excel with only the fallback row, recorded as current. Its parsed
  // items are empty, so purge verification must refuse deletion until
  // the invoice is re-archived from the real originals.
  const originals = [
    { id: 'item_0', name: 'طماطم', quantity: 2, unitPrice: 50, total: 100 },
    { id: 'item_1', name: 'بصل', quantity: 1, unitPrice: 50, total: 50 },
  ];
  const hollowReport = computePurchaseReport({
    purchases: [purchase],
    branches: [{ id: 'br_1', orgId: 'org_1', name: 'فرع' } as any],
    suppliers: [],
    filters: DEFAULT_PURCHASE_REPORT_FILTERS,
    itemsByPurchaseId: { pur_1: [] },
  });
  const { bytes: hollowBytes } = await generatePurchaseReportExcel({
    report: hollowReport,
  });
  const hollowParsed = await parseArchivedPurchaseItems(hollowBytes);
  assert.equal(archivedItemsMatchOriginal(originals, hollowParsed), false);

  // Re-archiving from the originals produces a copy that matches.
  const repairedReport = computePurchaseReport({
    purchases: [purchase],
    branches: [{ id: 'br_1', orgId: 'org_1', name: 'فرع' } as any],
    suppliers: [],
    filters: DEFAULT_PURCHASE_REPORT_FILTERS,
    itemsByPurchaseId: { pur_1: originals },
  });
  const { bytes: repairedBytes } = await generatePurchaseReportExcel({
    report: repairedReport,
  });
  assert.equal(
    archivedItemsMatchOriginal(
      originals,
      await parseArchivedPurchaseItems(repairedBytes)
    ),
    true
  );
});

test('bulk purge reports invoices repaired by re-archival', async () => {
  const { purgeArchivedPurchasesBulk } = await import(
    '../services/archiveSyncService'
  );
  const outcome = await purgeArchivedPurchasesBulk(['a', 'b'], async (id) =>
    id === 'a'
      ? { deletedItems: 2, repaired: true }
      : { deletedItems: 1 }
  );
  assert.deepEqual(outcome.succeeded, [
    { purchaseId: 'a', deletedItems: 2, repaired: true },
    { purchaseId: 'b', deletedItems: 1 },
  ]);
});

/* ---------------- Shift closings purge ---------------- */

const closing = {
  id: 'clo_1',
  orgId: 'org_1',
  branchId: 'br_1',
  branchName: 'فرع',
  employeeId: 'u2',
  employeeName: 'عامل',
  date: '2026-12-20',
  period: 'morning',
  cashSales: 1000,
  cardSales: 500,
  totalSales: 1500,
  expenses: 200,
  remainingInBox: 800,
  netPeriod: 1300,
  notes: 'ملاحظة وردية',
  status: 'approved',
  attachmentIds: [],
  reviewedBy: 'u1',
  reviewedByName: 'المدير',
  reviewedAt: '2026-12-20T10:00:00.000Z',
  createdAt: '2026-12-20T08:00:00.000Z',
  updatedAt: '2026-12-20T10:00:00.000Z',
} as any;

const closingArchive = {
  closingId: 'clo_1',
  orgId: 'org_1',
  branchId: 'br_1',
  yearMonth: '2026-12',
  archiveStatus: 'archived',
  driveExcelFileId: 'file_c1',
  drivePayloadHash: 'b'.repeat(64),
  driveRevision: 1,
  updatedAt: '2026-12-20T11:00:00.000Z',
} as any;

test('closing purge counter excludes purged, unarchived and detail-less', async () => {
  const { selectPurgeableClosings, presentClosingDetailFields } = await import(
    '../services/archiveSyncService'
  );
  const map = new Map([['clo_1', closingArchive]]);
  assert.deepEqual(presentClosingDetailFields(closing), [
    'notes',
    'reviewedBy',
    'reviewedByName',
    'reviewedAt',
  ]);
  assert.equal(selectPurgeableClosings([closing], map).length, 1);
  assert.equal(
    selectPurgeableClosings(
      [{ ...closing, detailsPurgedAt: '2026-12-24T00:00:00.000Z' }],
      map
    ).length,
    0
  );
  assert.equal(selectPurgeableClosings([closing], new Map()).length, 0);
  assert.equal(
    selectPurgeableClosings([{ ...closing, status: 'pending_review' }], map).length,
    0
  );
  const bare = { ...closing, notes: undefined, reviewedBy: undefined, reviewedByName: undefined, reviewedAt: undefined };
  assert.equal(selectPurgeableClosings([bare], map).length, 0);
  // Correction after archival makes the archive stale, not purgeable.
  assert.equal(
    selectPurgeableClosings(
      [{ ...closing, correctedAt: '2026-12-21T00:00:00.000Z' }],
      map
    ).length,
    0
  );
});

test('archived closing Excel parses back and matches before purge', async () => {
  const { generateClosingExcelWorkbook } = await import(
    '../services/excelReportService'
  );
  const { parseArchivedClosingDetails, archivedClosingMatchesOriginal } =
    await import('../services/archiveSyncService');
  const org = { id: 'org_1', name: 'مؤسسة', currency: 'SAR', ownerName: 'المدير' } as any;
  const branch = { id: 'br_1', orgId: 'org_1', name: 'فرع', code: 'B-01' } as any;
  const generated = await generateClosingExcelWorkbook({
    closing,
    org,
    branch,
    revision: 1,
  });
  const parsed = await parseArchivedClosingDetails(generated.bytes);
  assert.equal(parsed.closingId, 'clo_1');
  assert.equal(parsed.notes, 'ملاحظة وردية');
  assert.equal(parsed.reviewedByName, 'المدير');
  assert.equal(parsed.halalas.totalSales, 150000);
  const record = { ...closingArchive, drivePayloadHash: generated.payloadHash };
  assert.equal(archivedClosingMatchesOriginal(closing, record, parsed), true);
  // Wrong recorded hash (hollow/stale archive) refuses deletion.
  assert.equal(
    archivedClosingMatchesOriginal(closing, closingArchive, parsed),
    false
  );
  // Totals changed after archival refuse deletion.
  assert.equal(
    archivedClosingMatchesOriginal(
      { ...closing, cashSales: 1001, totalSales: 1501 },
      record,
      parsed
    ),
    false
  );
});


test('auto purge after archival is wired with recursion guard', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('../context/AuthContext.tsx', import.meta.url), 'utf8');
  // Both archive paths (fresh + already-archived) auto-purge closings and purchases.
  assert.equal(src.match(/autoPurgeClosingAfterArchive\(closing,/g)?.length, 2);
  assert.equal(src.match(/autoPurgePurchaseAfterArchive\(purchase,/g)?.length, 2);
  // Purge-repair re-archival must not recurse into auto purge.
  assert.equal(src.match(/skipAutoPurge: true/g)?.length, 2);
  // Already-purged is success, other purge failures surface after archival.
  assert.match(src, /تعذر حذف تفاصيله تلقائيًا/);
  assert.match(src, /تعذر حذف تفاصيلها تلقائيًا/);
});
