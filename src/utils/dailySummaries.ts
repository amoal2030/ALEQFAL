import type { DailySummary, ShiftClosing } from '../types';

/**
 * Daily summary documents (`dailySummaries` collection).
 *
 * One small document per organization + branch + date + shift, written when
 * a shift closing is approved and refreshed on administrative correction.
 * Financial reports read these summaries for approved closings and merge
 * them over the closings they already loaded, so older periods can be
 * reported from the summary rows without re-reading full closing documents
 * (attachments/notes/detail fields). When summaries are unavailable
 * (collection rules/index not published yet, or a closing predates this
 * feature) reports fall back to the closings path unchanged.
 */

const sanitizeIdPart = (value: string): string =>
  String(value || '').replace(/[^A-Za-z0-9_-]/g, '_');

export function dailySummaryId(params: {
  orgId: string;
  branchId: string;
  date: string;
  period: string;
}): string {
  return [
    'ds',
    sanitizeIdPart(params.orgId),
    sanitizeIdPart(params.branchId),
    sanitizeIdPart(params.date),
    sanitizeIdPart(params.period),
  ].join('_');
}

export function buildDailySummary(
  closing: ShiftClosing,
  nowIso: string
): DailySummary {
  return {
    id: dailySummaryId(closing),
    orgId: closing.orgId,
    branchId: closing.branchId,
    branchName: closing.branchName,
    employeeId: closing.employeeId,
    employeeName: closing.employeeName,
    closingId: closing.id,
    date: closing.date,
    period: closing.period,
    cashSales: closing.cashSales,
    cardSales: closing.cardSales,
    totalSales: closing.totalSales,
    expenses: closing.expenses,
    remainingInBox: closing.remainingInBox,
    netPeriod: closing.netPeriod,
    closingsCount: 1,
    status: 'approved',
    updatedAt: nowIso,
  };
}

/** Report row shaped like a closing, built from a summary document. */
export function summaryToClosingRow(summary: DailySummary): ShiftClosing {
  return {
    id: summary.closingId,
    orgId: summary.orgId,
    branchId: summary.branchId,
    branchName: summary.branchName,
    employeeId: summary.employeeId,
    employeeName: summary.employeeName,
    date: summary.date,
    period: summary.period,
    cashSales: summary.cashSales,
    cardSales: summary.cardSales,
    totalSales: summary.totalSales,
    expenses: summary.expenses,
    remainingInBox: summary.remainingInBox,
    netPeriod: summary.netPeriod,
    status: 'approved',
    attachmentIds: [],
    createdAt: summary.updatedAt,
    updatedAt: summary.updatedAt,
  };
}

/**
 * Merge summary rows over loaded closings. A summary wins over the closing
 * with the same closingId (it carries the latest approved/corrected
 * totals); summaries whose closing is not loaded (older than the recent
 * window) are added; closings without a summary (historical, or summary
 * write not yet permitted) stay as they are — the old path is the fallback,
 * so totals never lose a closing that has no summary yet.
 */
export function mergeClosingsWithSummaries(
  closings: ShiftClosing[],
  summaries: DailySummary[]
): ShiftClosing[] {
  if (!summaries.length) return closings;
  const summaryByClosingId = new Map<string, DailySummary>();
  for (const summary of summaries) {
    if (summary?.closingId) summaryByClosingId.set(summary.closingId, summary);
  }
  if (!summaryByClosingId.size) return closings;

  const seen = new Set<string>();
  const merged = closings.map((closing) => {
    const summary = summaryByClosingId.get(closing.id);
    if (!summary) return closing;
    seen.add(closing.id);
    // Keep detail fields already loaded (notes/attachments) when present.
    return { ...summaryToClosingRow(summary), notes: closing.notes, attachmentIds: closing.attachmentIds };
  });
  for (const summary of summaryByClosingId.values()) {
    if (!seen.has(summary.closingId)) merged.push(summaryToClosingRow(summary));
  }
  return merged;
}
