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
import type { Purchase, PurchaseArchiveRecord, PurchaseLineItem } from '../types';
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
