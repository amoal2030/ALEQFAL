import assert from 'node:assert/strict';
import test from 'node:test';
import {
  archivedItemsMatchOriginal,
  isPurchaseArchiveCurrent,
  parseArchivedPurchaseItems,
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
