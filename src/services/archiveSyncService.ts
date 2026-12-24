/**
 * Archive-to-Drive sync helpers (phase 1: purchase invoices).
 *
 * Plan agreed with the owner: archive to Google Drive first, delete the
 * heavy detail from Firestore only after the Drive copy is verified, and
 * show the detail again by syncing it back from Drive when needed.
 *
 * Phase 1 deletes only the line items (subcollection + inline list). The
 * light purchase summary doc stays, so report totals never break. Nothing
 * here touches Firestore; callers verify before deleting.
 */
import ExcelJS from 'exceljs';
import type {
  ClosingArchiveRecord,
  Purchase,
  PurchaseArchiveRecord,
  PurchaseLineItem,
  ShiftClosing,
} from '../types';
import { normalizeToIsoTimestamp } from '../utils/subscription';

export const ARCHIVED_ITEMS_SHEET = 'أصناف الفواتير';
const FALLBACK_ITEM_NAME = 'فاتورة إجمالية بدون تفصيل أصناف';

/** True only when the archive record matches the current purchase version. */
export function isPurchaseArchiveCurrent(
  purchase: Purchase,
  archive: PurchaseArchiveRecord | null | undefined
): boolean {
  return Boolean(
    archive &&
      archive.purchaseId === purchase.id &&
      archive.orgId === purchase.orgId &&
      archive.archiveStatus === 'archived' &&
      archive.driveExcelFileId &&
      archive.drivePayloadHash &&
      normalizeToIsoTimestamp(archive.sourceUpdatedAt) ===
        normalizeToIsoTimestamp(purchase.updatedAt)
  );
}

/**
 * Marker left on the purchase doc after its details were purged: the purge
 * always writes `items: []` (an explicitly allowed field), while a purchase
 * whose items still live in the subcollection has no inline `items` field
 * at all and a legacy inline invoice has a non-empty one. Invoices purged
 * before this marker existed have no marker either, so their presence must
 * be checked once against the items subcollection (see
 * purchaseNeedsDetailsPresenceCheck).
 */
export function isPurchaseDetailsPurged(purchase: Purchase): boolean {
  return Array.isArray(purchase.items) && purchase.items.length === 0;
}

/** Archived-current invoice whose remaining details are not yet known. */
export function purchaseNeedsDetailsPresenceCheck(
  purchase: Purchase,
  archive: PurchaseArchiveRecord | null | undefined
): boolean {
  return (
    isPurchaseArchiveCurrent(purchase, archive) &&
    purchase.items === undefined
  );
}

/**
 * Invoices eligible for the bulk purge banner/button: archive current AND
 * details still in the database. `detailsPresence` maps purchaseId -> the
 * items subcollection still has documents; invoices not yet checked are
 * excluded so the banner never counts already-purged invoices.
 */
export function selectPurgeablePurchases(
  purchases: readonly Purchase[],
  archiveByPurchaseId: ReadonlyMap<string, PurchaseArchiveRecord>,
  detailsPresence: Readonly<Record<string, boolean>>
): Purchase[] {
  return purchases.filter((purchase) => {
    if (!isPurchaseArchiveCurrent(purchase, archiveByPurchaseId.get(purchase.id))) {
      return false;
    }
    if (Array.isArray(purchase.items)) return purchase.items.length > 0;
    return detailsPresence[purchase.id] === true;
  });
}

function cellText(value: ExcelJS.CellValue): string {
  if (value == null) return '';
  if (typeof value === 'object') {
    const rich = value as { text?: string; result?: unknown };
    if (typeof rich.text === 'string') return rich.text.trim();
    if (rich.result != null) return String(rich.result).trim();
    return '';
  }
  return String(value).trim();
}

function cellNumber(value: ExcelJS.CellValue): number {
  if (typeof value === 'number') return value;
  const parsed = Number(cellText(value).replace(/,/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Parses line items back out of an archived purchase Excel file
 * (sheet «أصناف الفواتير», columns E..H = name, quantity, unit price, total).
 * Skips the banner/header, the grand-total row and the legacy fallback row.
 */
export async function parseArchivedPurchaseItems(
  bytes: Uint8Array
): Promise<PurchaseLineItem[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as unknown as ArrayBuffer);
  const sheet = workbook.getWorksheet(ARCHIVED_ITEMS_SHEET);
  if (!sheet) {
    throw new Error('ملف الأرشيف لا يحتوي ورقة أصناف الفواتير.');
  }
  const items: PurchaseLineItem[] = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber <= 2) return; // banner + header
    const firstCell = cellText(row.getCell(1).value);
    if (firstCell.startsWith('إجمالي الأصناف')) return;
    const name = cellText(row.getCell(5).value);
    if (!name || name === FALLBACK_ITEM_NAME) return;
    items.push({
      id: `drive_item_${items.length}`,
      name,
      quantity: cellNumber(row.getCell(6).value),
      unitPrice: cellNumber(row.getCell(7).value),
      total: cellNumber(row.getCell(8).value),
    });
  });
  return items;
}

const toHalalas = (value: number) => Math.round(value * 100);

/**
 * Safety gate before deleting Firestore items: the Drive copy must carry
 * the same items (count, names, quantities and halala totals) as the
 * original. Any mismatch aborts the purge.
 */
export function archivedItemsMatchOriginal(
  original: PurchaseLineItem[],
  archived: PurchaseLineItem[]
): boolean {
  if (original.length !== archived.length) return false;
  return original.every((item, index) => {
    const copy = archived[index];
    return (
      item.name.trim() === copy.name.trim() &&
      item.quantity === copy.quantity &&
      toHalalas(item.unitPrice) === toHalalas(copy.unitPrice) &&
      toHalalas(item.total) === toHalalas(copy.total)
    );
  });
}

export interface BulkPurgeOutcome {
  succeeded: Array<{ purchaseId: string; deletedItems: number; repaired?: boolean }>;
  skipped: Array<{ purchaseId: string; reason: string }>;
  /** True when the manager stopped the run before every invoice was tried. */
  stopped: boolean;
}

/**
 * Bulk version of the one-invoice purge: runs the exact same verified
 * purge per invoice, sequentially (Drive downloads + Firestore reads stay
 * gentle on the daily quota), skipping any invoice whose verification
 * fails and reporting why. Summaries/totals are untouched by the purge
 * itself; already-purged invoices surface as skips, never as deletions.
 */
export async function purgeArchivedPurchasesBulk(
  purchaseIds: string[],
  purgeOne: (purchaseId: string) => Promise<{ deletedItems: number; repaired?: boolean }>,
  options?: {
    onProgress?: (done: number, total: number, outcome: BulkPurgeOutcome) => void;
    shouldStop?: () => boolean;
  }
): Promise<BulkPurgeOutcome> {
  const outcome: BulkPurgeOutcome = { succeeded: [], skipped: [], stopped: false };
  let done = 0;
  for (const purchaseId of purchaseIds) {
    if (options?.shouldStop?.()) {
      outcome.stopped = true;
      break;
    }
    try {
      const result = await purgeOne(purchaseId);
      outcome.succeeded.push({
        purchaseId,
        deletedItems: result.deletedItems,
        ...(result.repaired ? { repaired: true } : {}),
      });
    } catch (err: any) {
      outcome.skipped.push({
        purchaseId,
        reason: err?.message || 'تعذر حذف التفاصيل بعد الأرشفة.',
      });
    }
    done += 1;
    options?.onProgress?.(done, purchaseIds.length, outcome);
  }
  return outcome;
}

/** Group skip reasons with counts, most frequent first, for the report. */
export function summarizeBulkPurgeSkips(
  skipped: BulkPurgeOutcome['skipped']
): Array<{ reason: string; count: number }> {
  const counts = new Map<string, number>();
  for (const entry of skipped) {
    counts.set(entry.reason, (counts.get(entry.reason) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count);
}

/* ------------------------------------------------------------------ */
/* Shift closings: same archive -> verify -> purge-details plan.      */
/* A closing has no items subcollection; its heavy detail lives in    */
/* fields on the doc itself. The summary (branch/date/period/employee */
/* and every financial total) stays so reports never break; only the  */
/* detail fields below are deleted, after the Drive Excel copy is     */
/* downloaded back and proven to carry the same payload hash and      */
/* financial halalas. Details are shown again by syncing from Drive.  */
/* ------------------------------------------------------------------ */

export const CLOSING_DETAIL_FIELDS = [
  'notes',
  'rejectionReason',
  'correctionReason',
  'previousValues',
  'reviewedBy',
  'reviewedByName',
  'reviewedAt',
  'correctedBy',
  'correctedByName',
  'attachments',
] as const;

export type ClosingDetailField = (typeof CLOSING_DETAIL_FIELDS)[number];

/** Detail fields still present (non-empty) on the closing doc. */
export function presentClosingDetailFields(
  closing: ShiftClosing
): ClosingDetailField[] {
  return CLOSING_DETAIL_FIELDS.filter((field) => {
    const value = (closing as unknown as Record<string, unknown>)[field];
    if (value == null) return false;
    if (typeof value === 'string') return value.trim().length > 0;
    if (Array.isArray(value)) return value.length > 0;
    return true;
  });
}

export function isClosingDetailsPurged(closing: ShiftClosing): boolean {
  return Boolean(closing.detailsPurgedAt);
}

/**
 * True only when the archive record matches the closing's current
 * version: archived, Drive file + payload hash recorded, and no admin
 * correction after the archived snapshot. `correctedAt` is kept on the
 * doc even after a details purge so this check keeps working.
 */
export function isClosingArchiveCurrent(
  closing: ShiftClosing,
  archive: ClosingArchiveRecord | null | undefined
): boolean {
  return Boolean(
    closing.status === 'approved' &&
      archive &&
      archive.closingId === closing.id &&
      archive.orgId === closing.orgId &&
      archive.archiveStatus === 'archived' &&
      archive.driveExcelFileId &&
      archive.drivePayloadHash &&
      (!closing.correctedAt ||
        archive.sourceCorrectionAt === closing.correctedAt)
  );
}

/**
 * Closings eligible for the bulk purge banner/button: archive current,
 * not already purged, and detail fields still in the database.
 */
export function selectPurgeableClosings(
  closings: readonly ShiftClosing[],
  archiveByClosingId: ReadonlyMap<string, ClosingArchiveRecord>
): ShiftClosing[] {
  return closings.filter(
    (closing) =>
      !isClosingDetailsPurged(closing) &&
      isClosingArchiveCurrent(closing, archiveByClosingId.get(closing.id)) &&
      presentClosingDetailFields(closing).length > 0
  );
}

export interface ArchivedClosingDetails {
  closingId: string;
  payloadHash: string;
  revision: number;
  /** Financial halalas read from the sheet, keyed like the summary. */
  halalas: {
    cash: number;
    card: number;
    totalSales: number;
    expenses: number;
    remainingInBox: number;
    netPeriod: number;
  };
  notes: string;
  rejectionReason: string;
  correctionReason: string;
  previousValuesText: string;
  reviewedByName: string;
  reviewedAt: string;
  correctedByName: string;
  correctedAt: string;
}

const CLOSING_SHEET = 'تقرير الإقفال';

function closingLabelMap(sheet: ExcelJS.Worksheet) {
  const map = new Map<string, Array<string | number>>();
  sheet.eachRow((row) => {
    const c1 = cellText(row.getCell(1).value);
    const c3 = cellText(row.getCell(3).value);
    if (c1) {
      map.set(c1, [
        cellText(row.getCell(2).value),
        cellNumber(row.getCell(3).value),
      ]);
    }
    if (c3) map.set(c3, [cellText(row.getCell(4).value), 0]);
  });
  return map;
}

/**
 * Parses the detail section back out of an archived closing Excel file
 * (sheet «تقرير الإقفال») for Drive-sync display and purge verification.
 */
export async function parseArchivedClosingDetails(
  bytes: Uint8Array
): Promise<ArchivedClosingDetails> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as unknown as ArrayBuffer);
  const sheet = workbook.getWorksheet(CLOSING_SHEET);
  if (!sheet) {
    throw new Error('ملف الأرشيف لا يحتوي ورقة تقرير الإقفال.');
  }
  const labels = closingLabelMap(sheet);
  const text = (label: string) => String(labels.get(label)?.[0] ?? '').trim();
  const halalas = (label: string) => Math.round(Number(labels.get(label)?.[1] ?? 0));
  const clean = (value: string) =>
    value === '-' || value === 'لا توجد ملاحظات' ? '' : value;
  return {
    closingId: text('معرّف الإقفال'),
    payloadHash: text('بصمة البيانات SHA-256'),
    revision: Number(text('رقم إصدار الأرشفة')) || 0,
    halalas: {
      cash: halalas('مبيعات النقد (كاش)'),
      card: halalas('مبيعات الشبكة (POS)'),
      totalSales: halalas('إجمالي المبيعات'),
      expenses: halalas('المشتريات والمصروفات'),
      remainingInBox: halalas('الباقي في الصندوق'),
      netPeriod: halalas('صافي الفترة'),
    },
    notes: clean(text('ملاحظات مسجل الإقفال')),
    rejectionReason: clean(text('سبب إرجاع سابق')),
    correctionReason: clean(text('سبب التصحيح الإداري')),
    previousValuesText: clean(text('القيم المالية قبل التصحيح')),
    reviewedByName: clean(text('المراجع / المعتمد')),
    reviewedAt: clean(text('تاريخ الاعتماد')),
    correctedByName: clean(text('منفذ التصحيح الإداري')),
    correctedAt: clean(text('تاريخ التصحيح الإداري')),
  };
}

/**
 * Safety gate before deleting closing detail fields: the Drive copy
 * must be this closing's file, carry the recorded payload hash (which
 * covers notes/review/correction/previous values), and its financial
 * halalas must equal the summary that stays in the database.
 */
export function archivedClosingMatchesOriginal(
  closing: ShiftClosing,
  archive: ClosingArchiveRecord,
  archived: ArchivedClosingDetails
): boolean {
  if (archived.closingId !== closing.id) return false;
  if (!archive.drivePayloadHash || archived.payloadHash !== archive.drivePayloadHash) {
    return false;
  }
  return (
    archived.halalas.cash === toHalalas(closing.cashSales) &&
    archived.halalas.card === toHalalas(closing.cardSales) &&
    archived.halalas.totalSales === toHalalas(closing.totalSales) &&
    archived.halalas.expenses === toHalalas(closing.expenses) &&
    archived.halalas.remainingInBox === toHalalas(closing.remainingInBox) &&
    archived.halalas.netPeriod === toHalalas(closing.netPeriod)
  );
}

/** Same sequential verified bulk runner, for closings. */
export const purgeArchivedClosingsBulk = purgeArchivedPurchasesBulk;
