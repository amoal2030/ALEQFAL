/**
 * Unified branch report — links shift closings (الورديات) with purchase
 * invoices (المشتريات) per branch and day.
 *
 * Purchase invoices carry a date but no shift period, so rows are grouped
 * by (date, branch): all shifts of that day are summed together and the
 * day's purchase invoices are counted once — never duplicated per shift.
 * Days that have purchases but no closing still appear (with zero sales)
 * so no invoice is hidden. All money math is integer halalas.
 */
import type { Purchase, ShiftClosing, ShiftPeriod } from '../types';
import { fromHalalas, toHalalas } from './accounting';

export interface UnifiedBranchReportRow {
  key: string;
  date: string;
  branchId: string;
  branchName: string;
  periods: ShiftPeriod[];
  closingsCount: number;
  purchasesCount: number;
  cashSales: number;
  cardSales: number;
  totalSales: number;
  purchasesTotal: number;
  /** totalSales - purchasesTotal */
  net: number;
}

export interface UnifiedBranchReport {
  rows: UnifiedBranchReportRow[];
  totals: {
    closingsCount: number;
    purchasesCount: number;
    cashSales: number;
    cardSales: number;
    totalSales: number;
    purchasesTotal: number;
    net: number;
  };
}

interface RowAccumulator {
  date: string;
  branchId: string;
  branchName: string;
  periods: Set<ShiftPeriod>;
  closingsCount: number;
  purchasesCount: number;
  cashHalalas: number;
  cardHalalas: number;
  purchasesHalalas: number;
}

export function buildUnifiedBranchReport(
  closings: ShiftClosing[],
  purchases: Purchase[]
): UnifiedBranchReport {
  const byKey = new Map<string, RowAccumulator>();
  const ensure = (date: string, branchId: string, branchName: string): RowAccumulator => {
    const key = `${date}|${branchId}`;
    let row = byKey.get(key);
    if (!row) {
      row = {
        date,
        branchId,
        branchName,
        periods: new Set<ShiftPeriod>(),
        closingsCount: 0,
        purchasesCount: 0,
        cashHalalas: 0,
        cardHalalas: 0,
        purchasesHalalas: 0,
      };
      byKey.set(key, row);
    } else if (!row.branchName && branchName) {
      row.branchName = branchName;
    }
    return row;
  };

  for (const c of closings) {
    const row = ensure(c.date, c.branchId, c.branchName || '');
    row.periods.add(c.period);
    row.closingsCount += 1;
    row.cashHalalas += toHalalas(c.cashSales);
    row.cardHalalas += toHalalas(c.cardSales);
  }

  for (const p of purchases) {
    const row = ensure(p.date, p.branchId, p.branchName || '');
    row.purchasesCount += 1;
    row.purchasesHalalas += toHalalas(p.totalAmount);
  }

  const periodOrder: ShiftPeriod[] = ['morning', 'evening'];
  const rows: UnifiedBranchReportRow[] = Array.from(byKey.values())
    .sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      return a.branchName.localeCompare(b.branchName, 'ar');
    })
    .map((r) => {
      const totalHalalas = r.cashHalalas + r.cardHalalas;
      return {
        key: `${r.date}|${r.branchId}`,
        date: r.date,
        branchId: r.branchId,
        branchName: r.branchName,
        periods: periodOrder.filter((p) => r.periods.has(p)),
        closingsCount: r.closingsCount,
        purchasesCount: r.purchasesCount,
        cashSales: fromHalalas(r.cashHalalas),
        cardSales: fromHalalas(r.cardHalalas),
        totalSales: fromHalalas(totalHalalas),
        purchasesTotal: fromHalalas(r.purchasesHalalas),
        net: fromHalalas(totalHalalas - r.purchasesHalalas),
      };
    });

  const totalsHalalas = rows.reduce(
    (acc, r) => ({
      closingsCount: acc.closingsCount + r.closingsCount,
      purchasesCount: acc.purchasesCount + r.purchasesCount,
      cash: acc.cash + toHalalas(r.cashSales),
      card: acc.card + toHalalas(r.cardSales),
      purchases: acc.purchases + toHalalas(r.purchasesTotal),
    }),
    { closingsCount: 0, purchasesCount: 0, cash: 0, card: 0, purchases: 0 }
  );
  const totalSalesHalalas = totalsHalalas.cash + totalsHalalas.card;

  return {
    rows,
    totals: {
      closingsCount: totalsHalalas.closingsCount,
      purchasesCount: totalsHalalas.purchasesCount,
      cashSales: fromHalalas(totalsHalalas.cash),
      cardSales: fromHalalas(totalsHalalas.card),
      totalSales: fromHalalas(totalSalesHalalas),
      purchasesTotal: fromHalalas(totalsHalalas.purchases),
      net: fromHalalas(totalSalesHalalas - totalsHalalas.purchases),
    },
  };
}
