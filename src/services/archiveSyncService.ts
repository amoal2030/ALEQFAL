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
