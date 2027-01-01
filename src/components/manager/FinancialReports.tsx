import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { resolveEffectivePermissions } from '../../utils/permissions';
import { SupportedLanguage } from '../../types';
import {
  formatCurrency,
  exportClosingsToCSV,
} from '../../utils/accounting';
import {
  generateClosingsSummaryExcel,
  generateUnifiedBranchReportExcel,
  downloadXlsxBytes,
} from '../../services/excelReportService';
import { fetchOrganizationPurchasesForReport } from '../../services/purchaseReportService';
import { buildUnifiedBranchReport } from '../../utils/unifiedBranchReport';
import { mergeClosingsWithSummaries } from '../../utils/dailySummaries';
import { fetchDailySummaries } from '../../services/dailySummaryService';
import { db } from '../../lib/firebase';
import type { DailySummary } from '../../types';
import type { Purchase } from '../../types';
import {
  BadgeVariant,
  BTN_PRIMARY,
  BTN_SECONDARY,
  BTN_SUCCESS,
  INPUT_CLASS,
  PageHeader,
  SELECT_CLASS,
  StatusBadge,
  SurfaceCard,
  TABLE_HEAD,
  TABLE_ROW,
  TABLE_WRAPPER,
} from '../common/UiPrimitives';
import {
  FileText,
  FileSpreadsheet,
  Download,
  Printer,
  ShieldCheck,
} from 'lucide-react';

const STATUS_MAP: Record<
  string,
  { labels: Record<SupportedLanguage, string>; variant: BadgeVariant }
> = {
  draft: {
    labels: { ar: 'مسودة', en: 'Draft', ur: 'مسودہ' },
    variant: 'neutral',
  },
  pending_review: {
    labels: { ar: 'مرسل للمراجعة', en: 'Pending Review', ur: 'جائزے کے لیے' },
    variant: 'warning',
  },
  approved: {
    labels: { ar: 'معتمد', en: 'Approved', ur: 'منظور شدہ' },
    variant: 'success',
  },
  rejected: {
    labels: { ar: 'معاد للتعديل', en: 'Returned', ur: 'ترمیم کے لیے واپس' },
    variant: 'danger',
  },
};

export const FinancialReports: React.FC = () => {
  const { closings, branches, employees, currentOrg, userProfile, loadOlderClosings } = useAuth();

  const { language, tr } = useLanguage();
  const effectivePerms = resolveEffectivePermissions(userProfile);
  const canExport = effectivePerms.canExportReports;

  const [statusScope, setStatusScope] = useState<'approved' | 'all' | 'pending_review' | 'draft'>('approved');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [selectedBranchId, setSelectedBranchId] = useState<string>('all');
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>('all');
  const [selectedPeriod, setSelectedPeriod] = useState<string>('all');

  // Quota guard: the live listener keeps a recent 30-day window; older
  // history loads only when the chosen filter can reach beyond it.
  // A custom range must load from its start date too — otherwise a range
  // starting before the window (e.g. 1 Dec picked on 1 Jan) silently
  // exported without its first days.
  const [dateFilterType, setDateFilterType] = useState<'today' | 'week' | 'month' | 'year' | 'all' | 'custom'>('month');
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [historyRetry, setHistoryRetry] = useState(0);
  React.useEffect(() => {
    const neededFrom =
      dateFilterType === 'year'
        ? `${new Date().getFullYear()}-01-01`
        : dateFilterType === 'all'
          ? ''
          : dateFilterType === 'custom' && fromDate
            ? fromDate
            : null;
    if (neededFrom === null) return;
    let cancelled = false;
    setHistoryLoading(true);
    setHistoryError(false);
    loadOlderClosings(neededFrom || undefined)
      .catch(() => {
        if (!cancelled) setHistoryError(true);
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateFilterType, fromDate, historyRetry]);

  const localDateStr = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const now = new Date();
  const todayStr = localDateStr(now);
  const oneWeekAgo = localDateStr(new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000));
  const firstOfMonth = localDateStr(new Date(now.getFullYear(), now.getMonth(), 1));
  const firstOfYear = localDateStr(new Date(now.getFullYear(), 0, 1));

  // Daily summaries for approved closings in the chosen range. When they
  // are unavailable (rules/index unpublished, quota) the fetch returns []
  // and the report uses the loaded closings exactly as before.
  const [dailySummaries, setDailySummaries] = useState<DailySummary[]>([]);
  const summaryFrom =
    dateFilterType === 'today' ? todayStr
    : dateFilterType === 'week' ? oneWeekAgo
    : dateFilterType === 'month' ? firstOfMonth
    : dateFilterType === 'year' ? firstOfYear
    : dateFilterType === 'custom' ? fromDate || undefined
    : undefined;
  const summaryTo =
    dateFilterType === 'custom' ? toDate || undefined
    : dateFilterType === 'today' || dateFilterType === 'week' ? todayStr
    : undefined;
  React.useEffect(() => {
    if (!currentOrg?.id || statusScope === 'pending_review' || statusScope === 'draft') {
      setDailySummaries([]);
      return;
    }
    let cancelled = false;
    fetchDailySummaries(db, currentOrg.id, summaryFrom, summaryTo).then((list) => {
      if (!cancelled) setDailySummaries(list);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentOrg?.id, statusScope, summaryFrom, summaryTo]);
  const reportClosings = React.useMemo(
    () => mergeClosingsWithSummaries(closings, dailySummaries),
    [closings, dailySummaries]
  );

  const filtered = reportClosings.filter((c) => {
    if (statusScope !== 'all' && c.status !== statusScope) return false;

    if (dateFilterType === 'today' && c.date !== todayStr) return false;
    if (dateFilterType === 'week' && (c.date < oneWeekAgo || c.date > todayStr)) return false;
    if (dateFilterType === 'month' && c.date < firstOfMonth) return false;
    if (dateFilterType === 'year' && c.date < firstOfYear) return false;
    if (dateFilterType === 'custom') {
      if (fromDate && c.date < fromDate) return false;
      if (toDate && c.date > toDate) return false;
    }

    if (selectedBranchId !== 'all' && c.branchId !== selectedBranchId) return false;
    if (selectedEmployeeId !== 'all' && c.employeeId !== selectedEmployeeId) return false;
    if (selectedPeriod !== 'all' && c.period !== selectedPeriod) return false;

    return true;
  });

  // Closings in the chosen range still awaiting approval: with the
  // approved-only scope they are absent from the statement, so name the
  // count and dates instead of leaving the gap unexplained.
  const pendingInRange = closings.filter((c) => {
    if (c.status !== 'pending_review') return false;
    if (dateFilterType === 'today' && c.date !== todayStr) return false;
    if (dateFilterType === 'week' && (c.date < oneWeekAgo || c.date > todayStr)) return false;
    if (dateFilterType === 'month' && c.date < firstOfMonth) return false;
    if (dateFilterType === 'year' && c.date < firstOfYear) return false;
    if (dateFilterType === 'custom') {
      if (fromDate && c.date < fromDate) return false;
      if (toDate && c.date > toDate) return false;
    }
    if (selectedBranchId !== 'all' && c.branchId !== selectedBranchId) return false;
    if (selectedEmployeeId !== 'all' && c.employeeId !== selectedEmployeeId) return false;
    if (selectedPeriod !== 'all' && c.period !== selectedPeriod) return false;
    return true;
  });
  const pendingDates = Array.from(new Set(pendingInRange.map((c) => c.date))).sort();

  const employeeFilterOptions = React.useMemo(() => {
    const map = new Map<string, { uid: string; label: string; isHistoricalOnly: boolean }>();
    employees.forEach((emp) => {
      map.set(emp.uid, {
        uid: emp.uid,
        label: emp.displayName || emp.email || emp.uid,
        isHistoricalOnly: false,
      });
    });
    closings.forEach((c) => {
      if (c.employeeId && !map.has(c.employeeId)) {
        map.set(c.employeeId, {
          uid: c.employeeId,
          label: `${c.employeeName || c.employeeId} (${tr('عضو سابق', 'Former Member', 'سابق رکن')})`,
          isHistoricalOnly: true,
        });
      }
    });
    return Array.from(map.values());
  }, [employees, closings, tr]);

  const totalCash = filtered.reduce((acc, c) => acc + c.cashSales, 0);
  const totalCard = filtered.reduce((acc, c) => acc + c.cardSales, 0);
  const totalSales = filtered.reduce((acc, c) => acc + c.totalSales, 0);
  const totalExpenses = filtered.reduce((acc, c) => acc + c.expenses, 0);
  const totalRemainingInBox = filtered.reduce((acc, c) => acc + c.remainingInBox, 0);
  const totalNetPeriod = filtered.reduce((acc, c) => acc + c.netPeriod, 0);

  const [exportingXlsx, setExportingXlsx] = useState(false);

  // Unified branch report (shifts + purchase invoices). Manager-only,
  // because purchase invoices are manager-scoped; purchases come from the
  // same session-cached fetch the purchase reports screen uses, so opening
  // this view after that screen costs no extra Firestore reads.
  const isManager = userProfile?.role === 'manager' && userProfile?.isActive === true;
  const [reportMode, setReportMode] = useState<'closings' | 'unified'>('closings');
  const [unifiedPurchases, setUnifiedPurchases] = useState<Purchase[] | null>(null);
  const [unifiedLoading, setUnifiedLoading] = useState(false);
  const [unifiedError, setUnifiedError] = useState<string | null>(null);
  const [pendingUnifiedExport, setPendingUnifiedExport] = useState(false);

  React.useEffect(() => {
    if (reportMode !== 'unified' || !isManager || !currentOrg?.id || unifiedPurchases) return;
    let cancelled = false;
    setUnifiedLoading(true);
    setUnifiedError(null);
    fetchOrganizationPurchasesForReport(userProfile, currentOrg.id)
      .then((list) => {
        if (!cancelled) setUnifiedPurchases(list);
      })
      .catch((err: any) => {
        if (!cancelled) {
          setUnifiedError(
            err?.message ||
              tr(
                'تعذر تحميل فواتير المشتريات.',
                'Failed to load purchase invoices.',
                'خریداری کے انوائس لوڈ نہیں ہو سکے۔'
              )
          );
        }
      })
      .finally(() => {
        if (!cancelled) setUnifiedLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportMode, isManager, currentOrg?.id]);

  const unifiedReport = React.useMemo(() => {
    if (!unifiedPurchases) return null;
    const inRange = (date: string) => {
      if (dateFilterType === 'today') return date === todayStr;
      if (dateFilterType === 'week') return date >= oneWeekAgo && date <= todayStr;
      if (dateFilterType === 'month') return date >= firstOfMonth;
      if (dateFilterType === 'year') return date >= firstOfYear;
      if (dateFilterType === 'custom') {
        if (fromDate && date < fromDate) return false;
        if (toDate && date > toDate) return false;
      }
      return true;
    };
    const branchNameById = new Map(branches.map((b) => [b.id, b.name]));
    const purchasesInScope = unifiedPurchases
      .filter((p) => inRange(p.date))
      .filter((p) => selectedBranchId === 'all' || p.branchId === selectedBranchId)
      .map((p) => ({ ...p, branchName: p.branchName || branchNameById.get(p.branchId) || '' }));
    // Closings keep the approval scope; employee/period filters do not
    // apply to the day-level unified view.
    const closingsInScope = reportClosings
      .filter((c) => statusScope === 'all' || c.status === statusScope)
      .filter((c) => inRange(c.date))
      .filter((c) => selectedBranchId === 'all' || c.branchId === selectedBranchId);
    return buildUnifiedBranchReport(closingsInScope, purchasesInScope);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    unifiedPurchases,
    reportClosings,
    branches,
    statusScope,
    dateFilterType,
    fromDate,
    toDate,
    selectedBranchId,
  ]);

  const handleExportUnifiedXlsx = async () => {
    if (exportingXlsx || !unifiedReport) return;
    setExportingXlsx(true);
    try {
      const branchLabel =
        selectedBranchId === 'all'
          ? 'كل الفروع'
          : branches.find((b) => b.id === selectedBranchId)?.name || 'فرع محدد';
      const periodLabelAr =
        dateFilterType === 'today'
          ? `اليوم ${todayStr}`
          : dateFilterType === 'week'
            ? `آخر أسبوع (${oneWeekAgo} إلى ${todayStr})`
            : dateFilterType === 'month'
              ? `هذا الشهر (من ${firstOfMonth})`
              : dateFilterType === 'year'
                ? `هذا العام (من ${firstOfYear})`
                : dateFilterType === 'custom'
                  ? `من ${fromDate || 'البداية'} إلى ${toDate || 'اليوم'}`
                  : 'كل الفترات';
      const { bytes, fileName } = await generateUnifiedBranchReportExcel({
        rows: unifiedReport.rows,
        totals: unifiedReport.totals,
        org: currentOrg,
        scopeLabel: `الفرع: ${branchLabel} — الفترة: ${periodLabelAr}`,
      });
      downloadXlsxBytes(bytes, fileName);
    } finally {
      setExportingXlsx(false);
    }
  };

  // The unified Excel button also lives in the page header (visible on
  // mobile without scrolling to the unified section). Pressing it from
  // the closings view switches to the unified report, loads the purchase
  // invoices if needed, then exports once the data is ready.
  const handleRequestUnifiedExport = () => {
    if (exportingXlsx || pendingUnifiedExport) return;
    setReportMode('unified');
    if (unifiedReport && unifiedReport.rows.length > 0) {
      void handleExportUnifiedXlsx();
    } else {
      setPendingUnifiedExport(true);
    }
  };

  React.useEffect(() => {
    if (!pendingUnifiedExport) return;
    if (unifiedError) {
      setPendingUnifiedExport(false);
      return;
    }
    if (unifiedReport && !unifiedLoading) {
      setPendingUnifiedExport(false);
      if (unifiedReport.rows.length > 0) {
        void handleExportUnifiedXlsx();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingUnifiedExport, unifiedReport, unifiedLoading, unifiedError]);

  const currency = currentOrg?.currency || 'SAR';
  const locale = language === 'en' ? 'en-US' : language === 'ur' ? 'ur-PK' : 'ar-SA';

  const getStatus = (status: string) => {
    const entry = STATUS_MAP[status] || STATUS_MAP.draft;
    return { label: entry.labels[language] || entry.labels.ar, variant: entry.variant };
  };

  const periodLabel = (p: string) =>
    p === 'morning' ? tr('صباحية', 'Morning', 'صبح') : tr('مسائية', 'Evening', 'شام');

  const handleExportCSV = () => {
    if (historyLoading) return;
    exportClosingsToCSV(filtered, currency);
  };

  const handleExportXlsx = async () => {
    if (exportingXlsx) return;
    setExportingXlsx(true);
    try {
      const scopeLabel =
        statusScope === 'approved'
          ? tr('الإقفالات المعتمدة', 'Approved Closings', 'منظور شدہ کلوزنگز')
          : tr('شامل الحالات', 'All Statuses', 'تمام حالات');
      const { bytes, fileName } = await generateClosingsSummaryExcel({
        closings: filtered,
        org: currentOrg,
        statusScopeLabel: scopeLabel,
      });
      downloadXlsxBytes(bytes, fileName);
    } finally {
      setExportingXlsx(false);
    }
  };

  const handlePrint = () => {
    if (historyLoading) return;
    window.print();
  };

  return (
    <div className="space-y-6">
      <div className="no-print">
        <PageHeader
          title={tr(
            `التقارير المالية والمحاسبية الدقيقة (${filtered.length} وردية)`,
            `Financial & Accounting Reports (${filtered.length} shifts)`,
            `درست مالیاتی اور اکاؤنٹنگ رپورٹس (${filtered.length} شفٹس)`
          )}
          subtitle={tr(
            'كشف حساب تفصيلي لجميع فترات الورديات مع شريط المجاميع السفلية وإمكانية التصدير',
            'Detailed ledger across all shift periods with grand totals and official export tools',
            'تمام شفٹ ادوار کا تفصیلی مالیاتی بیان، کل میزان اور ایکسپورٹ کی سہولت کے ساتھ'
          )}
          icon={<FileText className="w-5 h-5" />}
          actions={
            canExport ? (
              <>
                {isManager && (
                  <button
                    type="button"
                    onClick={handleRequestUnifiedExport}
                    disabled={exportingXlsx || pendingUnifiedExport || historyLoading}
                    className={`${BTN_SUCCESS} w-full sm:w-auto`}
                  >
                    <FileSpreadsheet className="w-4 h-4" />
                    <span>
                      {exportingXlsx || pendingUnifiedExport
                        ? tr('جاري توليد Excel الموحد...', 'Generating unified Excel...', 'مشترکہ Excel تیار ہو رہا ہے...')
                        : tr('تصدير Excel: المبيعات والمشتريات والصافي', 'Export Excel: Sales, Purchases & Net', 'Excel: فروخت، خریداری اور خالص')}
                    </span>
                  </button>
                )}

                <button type="button" onClick={handleExportCSV} disabled={historyLoading} className={BTN_SECONDARY}>
                  <Download className="w-4 h-4 text-[#0E7C5B] dark:text-[#6FD3AE]" />
                  <span>{tr('تصدير (CSV)', 'Export CSV', 'CSV ایکسپورٹ')}</span>
                </button>

                <button
                  type="button"
                  onClick={handleExportXlsx}
                  disabled={exportingXlsx || historyLoading}
                  className={BTN_SECONDARY}
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>
                    {exportingXlsx
                      ? tr('جاري التوليد...', 'Generating...', 'تیار ہو رہا ہے...')
                      : tr('تصدير Excel الإقفالات', 'Export Closings Excel', 'کلوزنگز Excel ایکسپورٹ')}
                  </span>
                </button>

                <button type="button" onClick={handlePrint} disabled={historyLoading} className={BTN_PRIMARY}>
                  <Printer className="w-4 h-4" />
                  <span>{tr('طباعة التقرير / PDF', 'Print / PDF', 'پرنٹ / PDF')}</span>
                </button>
              </>
            ) : (
              <div className="px-3.5 py-2 rounded-xl text-xs bg-[#ECFDF5] dark:bg-[#053F30] text-slate-600 dark:text-slate-300 border border-[#CDEBDD] dark:border-[#1F5C46]">
                {tr(
                  'وضع العرض فقط — التصدير متاح لمن يملك صلاحية تصدير التقارير',
                  'View-only mode — export requires report export permission',
                  'صرف دیکھنے کا موڈ — ایکسپورٹ کے لیے رپورٹ ایکسپورٹ اختیار درکار ہے'
                )}
              </div>
            )
          }
        />
      </div>

      {historyLoading && (
        <div className="no-print px-4 py-3 rounded-xl text-xs font-bold bg-[#ECFDF5] dark:bg-[#053F30] text-[#064E3B] dark:text-slate-200 border border-[#CDEBDD] dark:border-[#1F5C46]">
          {tr(
            'جارٍ تحميل إقفالات الفترة كاملة... انتظر قبل التصدير حتى لا يخرج الكشف ناقصًا.',
            'Loading the full period closings... wait before exporting so the statement is not incomplete.',
            'مکمل مدت کی کلوزنگز لوڈ ہو رہی ہیں... ایکسپورٹ سے پہلے انتظار کریں۔'
          )}
        </div>
      )}
      {historyError && !historyLoading && (
        <div className="no-print flex flex-wrap items-center justify-between gap-2 px-4 py-3 rounded-xl text-xs font-bold bg-red-50 dark:bg-red-950 text-red-700 dark:text-red-200 border border-red-200 dark:border-red-800">
          <span>
            {tr(
              'تعذر تحميل إقفالات الفترة كاملة، فقد يكون الكشف ناقصًا. لا تصدّره الآن.',
              'Could not load the full period closings; the statement may be incomplete. Do not export it now.',
              'مکمل مدت کی کلوزنگز لوڈ نہیں ہو سکیں؛ بیان نامکمل ہو سکتا ہے۔'
            )}
          </span>
          <button
            type="button"
            onClick={() => setHistoryRetry((n) => n + 1)}
            className="px-3 py-1.5 rounded-xl bg-red-600 text-white"
          >
            {tr('إعادة المحاولة', 'Retry', 'دوبارہ کوشش')}
          </button>
        </div>
      )}
      {statusScope === 'approved' && pendingInRange.length > 0 && (
        <div className="no-print px-4 py-3 rounded-xl text-xs font-bold bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800">
          {tr(
            `تنبيه: ${pendingInRange.length} إقفال بانتظار الاعتماد داخل هذه الفترة (${pendingDates.join('، ')})، وهي غير داخلة في هذا الكشف حتى تُعتمد.`,
            `Note: ${pendingInRange.length} closing(s) in this period (${pendingDates.join(', ')}) await approval and are not in this statement until approved.`,
            `نوٹ: اس مدت میں ${pendingInRange.length} کلوزنگز منظوری کے منتظر ہیں اور بیان میں شامل نہیں۔`
          )}
        </div>
      )}

      {/* Report Mode Toggle (manager only for the unified view) */}
      {isManager && (
        <div className="no-print flex flex-wrap items-center gap-1.5 text-xs font-bold">
          <button
            type="button"
            onClick={() => setReportMode('closings')}
            className={`px-4 py-2 rounded-xl transition-colors ${
              reportMode === 'closings'
                ? 'bg-[#0B6B4F] text-white'
                : 'bg-[#ECFDF5] dark:bg-[#053F30] text-[#064E3B] dark:text-slate-300 hover:bg-[#DFF5EA] dark:hover:bg-[#0C6B4F]'
            }`}
          >
            {tr('تقرير الإقفالات', 'Closings Report', 'کلوزنگز رپورٹ')}
          </button>
          <button
            type="button"
            onClick={() => setReportMode('unified')}
            className={`px-4 py-2 rounded-xl transition-colors ${
              reportMode === 'unified'
                ? 'bg-[#0B6B4F] text-white'
                : 'bg-[#ECFDF5] dark:bg-[#053F30] text-[#064E3B] dark:text-slate-300 hover:bg-[#DFF5EA] dark:hover:bg-[#0C6B4F]'
            }`}
          >
            {tr(
              'تقرير الفروع الموحد: الورديات والمشتريات',
              'Unified Branch Report: Shifts & Purchases',
              'برانچز کی مشترکہ رپورٹ: شفٹس اور خریداری'
            )}
          </button>
        </div>
      )}

      {/* Financial Scope Badge & Integrity Notice */}
      <SurfaceCard className="no-print">
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#0E7C5B] dark:text-[#6FD3AE]" />
            <span className="text-slate-600 dark:text-slate-300 font-semibold">
              {tr('نطاق الاحتساب المالي:', 'Calculation Scope:', 'مالیاتی حساب کا دائرہ:')}
            </span>
            <StatusBadge variant={statusScope === 'approved' ? 'success' : 'neutral'}>
              {statusScope === 'approved'
                ? tr(
                    'الإقفالات المعتمدة رسمياً فقط (مطابقة مالية مؤكدة)',
                    'Officially Approved Closings Only (Verified)',
                    'صرف سرکاری منظور شدہ کلوزنگز (تصدیق شدہ)'
                  )
                : tr(
                    'شامل المسودات وغير المعتمد',
                    'Includes Drafts & Pending Records',
                    'مسودات اور غیر منظور شدہ ریکارڈز سمیت'
                  )}
            </StatusBadge>
          </div>

          <div className="flex items-center gap-1.5 text-xs font-bold">
            <span className="text-slate-500 dark:text-slate-400 font-medium">
              {tr('تغيير نطاق الاعتماد:', 'Scope:', 'دائرہ تبدیل کریں:')}
            </span>
            <button
              type="button"
              onClick={() => setStatusScope('approved')}
              className={`px-3 py-1.5 rounded-xl transition-colors ${
                statusScope === 'approved'
                  ? 'bg-[#0E7C5B] text-white'
                  : 'bg-[#ECFDF5] dark:bg-[#053F30] text-[#064E3B] dark:text-slate-300 hover:bg-[#DFF5EA] dark:hover:bg-[#0C6B4F]'
              }`}
            >
              {tr('المعتمدة فقط (افتراضي)', 'Approved Only (Default)', 'صرف منظور شدہ (ڈیفالٹ)')}
            </button>
            <button
              type="button"
              onClick={() => setStatusScope('all')}
              className={`px-3 py-1.5 rounded-xl transition-colors ${
                statusScope === 'all'
                  ? 'bg-[#0E7C5B] text-white'
                  : 'bg-[#ECFDF5] dark:bg-[#053F30] text-[#064E3B] dark:text-slate-300 hover:bg-[#DFF5EA] dark:hover:bg-[#0C6B4F]'
              }`}
            >
              {tr('كافة الحالات', 'All Statuses', 'تمام حالات')}
            </button>
          </div>
        </div>
      </SurfaceCard>

      {/* Filter Ribbon (Hidden in Print) */}
      <SurfaceCard className="no-print">
        <div className="space-y-3">
          {/* Quick Date Presets */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold pb-3 border-b border-[#DDF3E8] dark:border-[#1F5C46]">
            <span className="text-slate-500 dark:text-slate-400 me-2 font-semibold">
              {tr('الفترة الزمنية:', 'Date Range:', 'مدت:')}
            </span>
            {[
              { id: 'all', label: tr('كافة الفترات', 'All Time', 'تمام مدت') },
              { id: 'today', label: tr('اليوم', 'Today', 'آج') },
              { id: 'week', label: tr('آخر 7 أيام', 'Last 7 Days', 'گزشتہ 7 دن') },
              { id: 'month', label: tr('الشهر الحالي', 'This Month', 'موجودہ مہینہ') },
              { id: 'year', label: tr('السنة الحالية', 'This Year', 'موجودہ سال') },
              { id: 'custom', label: tr('تخصيص تاريخ', 'Custom Range', 'مخصوص تاریخ') },
            ].map((preset) => (
              <button
                type="button"
                key={preset.id}
                onClick={() => setDateFilterType(preset.id as any)}
                className={`px-3 py-1.5 rounded-xl transition-colors ${
                  dateFilterType === preset.id
                    ? 'bg-[#0E7C5B] text-white'
                    : 'bg-[#ECFDF5] dark:bg-[#053F30] text-[#064E3B] dark:text-slate-300 hover:bg-[#DFF5EA] dark:hover:bg-[#0C6B4F]'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>

          {/* Detailed Dropdowns */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-1">
            {dateFilterType === 'custom' && (
              <>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                    {tr('من تاريخ', 'From Date', 'تاریخ سے')}
                  </label>
                  <input
                    type="date"
                    value={fromDate}
                    onChange={(e) => setFromDate(e.target.value)}
                    className={`${INPUT_CLASS} py-2 text-xs font-mono-num`}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                    {tr('إلى تاريخ', 'To Date', 'تاریخ تک')}
                  </label>
                  <input
                    type="date"
                    value={toDate}
                    onChange={(e) => setToDate(e.target.value)}
                    className={`${INPUT_CLASS} py-2 text-xs font-mono-num`}
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                {tr('الفرع', 'Branch', 'برانچ')}
              </label>
              <select
                value={selectedBranchId}
                onChange={(e) => setSelectedBranchId(e.target.value)}
                className={`${SELECT_CLASS} py-2 text-xs`}
              >
                <option value="all">{tr('جميع الفروع', 'All Branches', 'تمام برانچز')}</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            {reportMode === 'closings' && (
            <>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                {tr('الموظف', 'Staff Member', 'ملازم')}
              </label>
              <select
                value={selectedEmployeeId}
                onChange={(e) => setSelectedEmployeeId(e.target.value)}
                className={`${SELECT_CLASS} py-2 text-xs`}
              >
                <option value="all">{tr('جميع الموظفين', 'All Staff', 'تمام ملازمین')}</option>
                {employeeFilterOptions.map((emp) => (
                  <option key={emp.uid} value={emp.uid}>
                    {emp.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                {tr('الفترة', 'Shift Period', 'شفٹ کا وقت')}
              </label>
              <select
                value={selectedPeriod}
                onChange={(e) => setSelectedPeriod(e.target.value)}
                className={`${SELECT_CLASS} py-2 text-xs`}
              >
                <option value="all">
                  {tr('الصباحية والمسائية', 'Morning & Evening', 'صبح اور شام')}
                </option>
                <option value="morning">{tr('صباحية', 'Morning', 'صبح')}</option>
                <option value="evening">{tr('مسائية', 'Evening', 'شام')}</option>
              </select>
            </div>
            </>
            )}
          </div>
        </div>
      </SurfaceCard>

      {/* Official Report Header for Print */}
      <div className="hidden print-only mb-6 text-center border-b pb-4">
        <h2 className="text-xl font-bold">
          {tr('تقرير إقفالات الوردية', 'Shift Closings Report', 'شفٹ کلوزنگز رپورٹ')} - {currentOrg?.name}
        </h2>
        <p className="text-xs text-gray-500">
          {tr('تاريخ الطباعة:', 'Print Date:', 'پرنٹ کی تاریخ:')} {new Date().toLocaleDateString(locale)} •{' '}
          {tr('العملة:', 'Currency:', 'کرنسی:')} {currency} •{' '}
          {tr('النطاق:', 'Scope:', 'دائرہ:')}{' '}
          {statusScope === 'approved'
            ? tr('الإقفالات المعتمدة', 'Approved Closings', 'منظور شدہ کلوزنگز')
            : tr('شامل', 'All Statuses', 'تمام')}
        </p>
      </div>

      {/* Unified Branch Report: shifts + purchase invoices per day/branch */}
      {reportMode === 'unified' && (
        <div className="space-y-4">
          <SurfaceCard>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-600 dark:text-slate-300 font-semibold">
                {tr(
                  'كل صف يجمع ورديات اليوم في الفرع مع فواتير مشتريات اليوم نفسه، والصافي = إجمالي المبيعات − المشتريات.',
                  'Each row combines the day\u2019s shifts at a branch with that day\u2019s purchase invoices; net = total sales \u2212 purchases.',
                  'ہر قطار میں برانچ کی دن کی شفٹس اور اسی دن کی خریداری شامل ہے؛ خالص = کل فروخت \u2212 خریداری۔'
                )}
              </p>
              {canExport && (
                <button
                  type="button"
                  onClick={handleRequestUnifiedExport}
                  disabled={
                    exportingXlsx ||
                    pendingUnifiedExport ||
                    unifiedLoading ||
                    !unifiedReport ||
                    unifiedReport.rows.length === 0
                  }
                  className={`${BTN_SUCCESS} w-full sm:w-auto`}
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>
                    {exportingXlsx || pendingUnifiedExport
                      ? tr('جاري توليد Excel الموحد...', 'Generating unified Excel...', 'مشترکہ Excel تیار ہو رہا ہے...')
                      : unifiedLoading
                        ? tr('جاري تحميل المشتريات...', 'Loading purchases...', 'خریداری لوڈ ہو رہی ہے...')
                        : tr('تصدير Excel: المبيعات والمشتريات والصافي', 'Export Excel: Sales, Purchases & Net', 'Excel: فروخت، خریداری اور خالص')}
                  </span>
                </button>
              )}
            </div>
          </SurfaceCard>

          {unifiedLoading && (
            <div className="py-12 text-center text-xs text-slate-400">
              {tr('جاري تحميل فواتير المشتريات...', 'Loading purchase invoices...', 'خریداری کے انوائس لوڈ ہو رہے ہیں...')}
            </div>
          )}
          {unifiedError && (
            <div className="py-8 text-center text-xs text-rose-600 dark:text-rose-400">
              {unifiedError}
            </div>
          )}

          {unifiedReport && !unifiedLoading && (
            <>
              {/* Unified totals cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 no-print">
                <div className="p-3.5 rounded-2xl bg-white dark:bg-[#0A5C44] border border-[#CDEBDD] dark:border-[#1F5C46] text-center">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 font-bold block mb-1">{tr('إجمالي المبيعات', 'Total Sales', 'کل فروخت')}</span>
                  <span className="font-mono-num font-extrabold text-[#064E3B] dark:text-white">{formatCurrency(unifiedReport.totals.totalSales, currency, language)}</span>
                </div>
                <div className="p-3.5 rounded-2xl bg-white dark:bg-[#0A5C44] border border-[#CDEBDD] dark:border-[#1F5C46] text-center">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 font-bold block mb-1">{tr('إجمالي المشتريات', 'Total Purchases', 'کل خریداری')}</span>
                  <span className="font-mono-num font-extrabold text-rose-600 dark:text-rose-400">{formatCurrency(unifiedReport.totals.purchasesTotal, currency, language)}</span>
                </div>
                <div className="p-3.5 rounded-2xl bg-[#08C99B]/10 border border-[#08C99B]/30 text-center">
                  <span className="text-[11px] text-[#0A6649] dark:text-[#08C99B] font-bold block mb-1">{tr('صافي الفترة', 'Period Net', 'مدت کا خالص')}</span>
                  <span className="font-mono-num font-extrabold text-[#0A6649] dark:text-[#08C99B]">{formatCurrency(unifiedReport.totals.net, currency, language)}</span>
                </div>
                <div className="p-3.5 rounded-2xl bg-white dark:bg-[#0A5C44] border border-[#CDEBDD] dark:border-[#1F5C46] text-center">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 font-bold block mb-1">{tr('الورديات / الفواتير', 'Shifts / Invoices', 'شفٹس / انوائس')}</span>
                  <span className="font-mono-num font-extrabold text-[#064E3B] dark:text-white">
                    {unifiedReport.totals.closingsCount} / {unifiedReport.totals.purchasesCount}
                  </span>
                </div>
              </div>
              {/* Mobile unified cards */}
              <div className="block md:hidden space-y-3 no-print">
                {unifiedReport.rows.map((row) => (
                  <SurfaceCard key={row.key}>
                    <div className="space-y-2.5 text-xs">
                      <div className="border-b border-[#DDF3E8] dark:border-[#1F5C46] pb-2">
                        <h4 className="font-bold text-[#064E3B] dark:text-white text-sm">{row.branchName}</h4>
                        <span className="text-[11px] text-slate-500">
                          {row.date}
                          {row.periods.length > 0 &&
                            ` • ${row.periods.map((p) => periodLabel(p)).join(' + ')}`}
                          {` • ${row.purchasesCount} ${tr('فاتورة مشتريات', 'purchase invoices', 'خریداری انوائس')}`}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="p-2 rounded-xl bg-[#ECFDF5] dark:bg-[#053F30] border border-[#CDEBDD] dark:border-[#1F5C46]">
                          <span className="text-[10px] text-slate-500 block">{tr('إجمالي المبيعات', 'Total Sales', 'کل فروخت')}</span>
                          <span className="font-mono-num font-bold">{row.totalSales.toFixed(2)}</span>
                        </div>
                        <div className="p-2 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900">
                          <span className="text-[10px] text-slate-500 block">{tr('المشتريات', 'Purchases', 'خریداری')}</span>
                          <span className="font-mono-num font-bold text-rose-600 dark:text-rose-400">{row.purchasesTotal.toFixed(2)}</span>
                        </div>
                        <div className="p-1.5 px-2 rounded-lg bg-[#ECFDF5] dark:bg-[#053F30] flex justify-between">
                          <span className="text-slate-500">{tr('الكاش:', 'Cash:', 'نقد:')}</span>
                          <span className="font-mono-num font-bold">{row.cashSales.toFixed(2)}</span>
                        </div>
                        <div className="p-1.5 px-2 rounded-lg bg-[#ECFDF5] dark:bg-[#053F30] flex justify-between">
                          <span className="text-slate-500">{tr('الشبكة:', 'Card:', 'کارڈ:')}</span>
                          <span className="font-mono-num font-bold">{row.cardSales.toFixed(2)}</span>
                        </div>
                      </div>
                      <div className="flex justify-between font-bold">
                        <span>{tr('الصافي', 'Net', 'خالص')}</span>
                        <span className={`font-mono-num ${row.net < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-[#0A6649] dark:text-[#08C99B]'}`}>
                          {row.net.toFixed(2)}
                        </span>
                      </div>
                    </div>
                  </SurfaceCard>
                ))}
              </div>

              {/* Desktop unified table */}
              <div className={`hidden md:block ${TABLE_WRAPPER}`}>
                <div className="overflow-x-auto">
                  <table className="w-full text-start text-xs sm:text-sm">
                    <thead className={TABLE_HEAD}>
                      <tr>
                        <th className="p-3.5 text-start">{tr('التاريخ', 'Date', 'تاریخ')}</th>
                        <th className="p-3.5 text-start">{tr('الفرع', 'Branch', 'برانچ')}</th>
                        <th className="p-3.5 text-start">{tr('الورديات', 'Shifts', 'شفٹس')}</th>
                        <th className="p-3.5 text-start">{tr('الكاش', 'Cash', 'نقد')}</th>
                        <th className="p-3.5 text-start">{tr('الشبكة', 'Card', 'کارڈ')}</th>
                        <th className="p-3.5 text-start">{tr('إجمالي المبيعات', 'Total Sales', 'کل فروخت')}</th>
                        <th className="p-3.5 text-start">{tr('المشتريات', 'Purchases', 'خریداری')}</th>
                        <th className="p-3.5 text-start">{tr('الصافي', 'Net', 'خالص')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {unifiedReport.rows.map((row) => (
                        <tr key={row.key} className={TABLE_ROW}>
                          <td className="p-3.5 font-mono-num font-bold text-[#064E3B] dark:text-white">{row.date}</td>
                          <td className="p-3.5 font-medium text-slate-700 dark:text-slate-300">{row.branchName}</td>
                          <td className="p-3.5 text-slate-700 dark:text-slate-300">
                            {row.periods.length > 0
                              ? row.periods.map((p) => periodLabel(p)).join(' + ')
                              : '—'}
                          </td>
                          <td className="p-3.5 font-mono-num font-bold text-[#0E7C5B] dark:text-[#6FD3AE]">{row.cashSales.toFixed(2)}</td>
                          <td className="p-3.5 font-mono-num font-bold text-[#0A6649] dark:text-[#08C99B]">{row.cardSales.toFixed(2)}</td>
                          <td className="p-3.5 font-mono-num font-extrabold text-[#064E3B] dark:text-white">{row.totalSales.toFixed(2)}</td>
                          <td className="p-3.5 font-mono-num text-rose-600 dark:text-rose-400">
                            {row.purchasesTotal.toFixed(2)}
                            <span className="text-[10px] text-slate-400"> ({row.purchasesCount})</span>
                          </td>
                          <td className={`p-3.5 font-mono-num font-bold ${row.net < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-[#0A6649] dark:text-[#08C99B]'}`}>
                            {row.net.toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-[#DFF5EA] dark:bg-[#053F30] border-t-2 border-[#CDEBDD] dark:border-[#1F5C46] font-mono-num text-xs sm:text-sm font-bold">
                      <tr>
                        <td colSpan={3} className="p-4 font-sans font-extrabold text-[#064E3B] dark:text-white">
                          {tr(
                            `إجمالي الفترة (${unifiedReport.totals.closingsCount} وردية، ${unifiedReport.totals.purchasesCount} فاتورة مشتريات):`,
                            `Period Total (${unifiedReport.totals.closingsCount} shifts, ${unifiedReport.totals.purchasesCount} purchase invoices):`,
                            `مدت کا کل (${unifiedReport.totals.closingsCount} شفٹس، ${unifiedReport.totals.purchasesCount} خریداری انوائس):`
                          )}
                        </td>
                        <td className="p-4 text-[#0E7C5B] dark:text-[#6FD3AE]">{unifiedReport.totals.cashSales.toFixed(2)}</td>
                        <td className="p-4 text-[#0A6649] dark:text-[#08C99B]">{unifiedReport.totals.cardSales.toFixed(2)}</td>
                        <td className="p-4 text-[#064E3B] dark:text-white">{unifiedReport.totals.totalSales.toFixed(2)}</td>
                        <td className="p-4 text-rose-600 dark:text-rose-400">{unifiedReport.totals.purchasesTotal.toFixed(2)}</td>
                        <td className="p-4 text-[#0A6649] dark:text-[#08C99B]">{unifiedReport.totals.net.toFixed(2)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
                {unifiedReport.rows.length === 0 && (
                  <div className="py-12 text-center text-xs text-slate-400">
                    {tr(
                      'لا توجد ورديات أو مشتريات مطابقة للفلاتر.',
                      'No shifts or purchases match the selected filters.',
                      'منتخب فلٹرز کے مطابق کوئی شفٹ یا خریداری نہیں ملی۔'
                    )}
                  </div>
                )}
              </div>

            </>
          )}
        </div>
      )}

      {reportMode === 'closings' && (
      <>
      {/* Mobile Report Cards (< 768px) */}
      <div className="block md:hidden space-y-3 no-print">
        {filtered.map((closing) => {
          const st = getStatus(closing.status);
          return (
            <SurfaceCard key={closing.id}>
              <div className="space-y-2.5 text-xs">
                <div className="flex items-center justify-between border-b border-[#DDF3E8] dark:border-[#1F5C46] pb-2">
                  <div>
                    <h4 className="font-bold text-[#064E3B] dark:text-white text-sm">{closing.branchName}</h4>
                    <span className="text-[11px] text-slate-500">
                      {closing.date} • {periodLabel(closing.period)} • {closing.employeeName}
                    </span>
                  </div>
                  <StatusBadge variant={st.variant}>{st.label}</StatusBadge>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="p-2 rounded-xl bg-[#ECFDF5] dark:bg-[#053F30] border border-[#CDEBDD] dark:border-[#1F5C46]">
                    <span className="text-[10px] text-slate-500 block font-medium">
                      {tr('إجمالي المبيعات', 'Total Sales', 'کل فروخت')}
                    </span>
                    <span className="font-mono-num font-bold text-[#064E3B] dark:text-white">
                      {closing.totalSales.toFixed(2)}
                    </span>
                  </div>
                  <div className="p-2 rounded-xl bg-[#08C99B]/10 border border-[#08C99B]/25">
                    <span className="text-[10px] text-[#0A6649] dark:text-[#08C99B] block font-medium">
                      {tr('صافي الفترة', 'Net Period', 'خالص مدت')}
                    </span>
                    <span className="font-mono-num font-bold text-[#0A6649] dark:text-[#08C99B]">
                      {closing.netPeriod.toFixed(2)}
                    </span>
                  </div>
                  <div className="p-1.5 px-2 rounded-lg bg-[#ECFDF5] dark:bg-[#053F30] text-[11px] flex justify-between">
                    <span className="text-slate-500">{tr('النقد:', 'Cash:', 'نقد:')}</span>
                    <span className="font-mono-num font-bold text-[#0E7C5B] dark:text-[#6FD3AE]">
                      {closing.cashSales.toFixed(2)}
                    </span>
                  </div>
                  <div className="p-1.5 px-2 rounded-lg bg-[#ECFDF5] dark:bg-[#053F30] text-[11px] flex justify-between">
                    <span className="text-slate-500">{tr('الشبكة:', 'Card:', 'کارڈ:')}</span>
                    <span className="font-mono-num font-bold text-[#0A6649] dark:text-[#08C99B]">
                      {closing.cardSales.toFixed(2)}
                    </span>
                  </div>
                </div>
              </div>
            </SurfaceCard>
          );
        })}

        {/* Mobile Grand Total Card */}
        {filtered.length > 0 && (
          <div className="p-4 rounded-2xl bg-[#064E3B] text-white border border-[#1F5C46] shadow-sm space-y-2">
            <span className="text-xs font-extrabold text-[#6FD3AE] block">
              {tr(
                `إجمالي الفترة المعروضة (${filtered.length} وردية)`,
                `Displayed Period Total (${filtered.length} shifts)`,
                `ظاہر شدہ مدت کا کل (${filtered.length} شفٹس)`
              )}
            </span>
            <div className="grid grid-cols-2 gap-2 text-xs font-mono-num">
              <div>
                <span className="text-[10px] font-sans text-slate-300 block">
                  {tr('إجمالي المبيعات', 'Total Sales', 'کل فروخت')}
                </span>
                <span className="text-sm font-bold text-white">{totalSales.toFixed(2)}</span>
              </div>
              <div>
                <span className="text-[10px] font-sans text-slate-300 block">
                  {tr('صافي الفترة', 'Net Period', 'خالص مدت')}
                </span>
                <span className="text-sm font-bold text-[#08C99B]">{totalNetPeriod.toFixed(2)}</span>
              </div>
              <div>
                <span className="text-[10px] font-sans text-slate-300 block">
                  {tr('مجموع النقد', 'Total Cash', 'کل نقد')}
                </span>
                <span className="text-xs text-[#6FD3AE]">{totalCash.toFixed(2)}</span>
              </div>
              <div>
                <span className="text-[10px] font-sans text-slate-300 block">
                  {tr('مجموع الشبكة', 'Total Card', 'کل کارڈ')}
                </span>
                <span className="text-xs text-[#08C99B]">{totalCard.toFixed(2)}</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Main Financial Report Table (Desktop & Print) */}
      <div className={`hidden md:block ${TABLE_WRAPPER}`}>
        <div className="overflow-x-auto">
          <table className="w-full text-start text-xs sm:text-sm">
            <thead className={TABLE_HEAD}>
              <tr>
                <th className="p-3.5 text-start">{tr('التاريخ', 'Date', 'تاریخ')}</th>
                <th className="p-3.5 text-start">{tr('الفرع', 'Branch', 'برانچ')}</th>
                <th className="p-3.5 text-start">{tr('الموظف', 'Staff', 'ملازم')}</th>
                <th className="p-3.5 text-start">{tr('الفترة', 'Period', 'وقت')}</th>
                <th className="p-3.5 text-start">{tr('النقد', 'Cash', 'نقد')}</th>
                <th className="p-3.5 text-start">{tr('الشبكة', 'Card', 'کارڈ')}</th>
                <th className="p-3.5 text-start">{tr('الإجمالي', 'Total', 'کل')}</th>
                <th className="p-3.5 text-start">{tr('المشتريات', 'Expenses', 'اخراجات')}</th>
                <th className="p-3.5 text-start">{tr('الباقي بالصندوق', 'Drawer Cash', 'باقی نقد')}</th>
                <th className="p-3.5 text-start">{tr('الصافي', 'Net', 'خالص')}</th>
                <th className="p-3.5 text-start">{tr('الحالة', 'Status', 'حیثیت')}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((closing) => {
                const st = getStatus(closing.status);
                return (
                  <tr key={closing.id} className={TABLE_ROW}>
                    <td className="p-3.5 font-mono-num font-bold text-[#064E3B] dark:text-white">
                      {closing.date}
                    </td>
                    <td className="p-3.5 text-slate-700 dark:text-slate-300 font-medium">
                      {closing.branchName}
                    </td>
                    <td className="p-3.5 text-slate-700 dark:text-slate-300">
                      {closing.employeeName}
                    </td>
                    <td className="p-3.5">
                      <span className="px-2 py-0.5 rounded-md text-xs bg-[#ECFDF5] dark:bg-[#053F30] border border-[#CDEBDD] dark:border-[#1F5C46] text-slate-700 dark:text-slate-300">
                        {periodLabel(closing.period)}
                      </span>
                    </td>
                    <td className="p-3.5 font-mono-num text-[#0E7C5B] dark:text-[#6FD3AE] font-bold">
                      {closing.cashSales.toFixed(2)}
                    </td>
                    <td className="p-3.5 font-mono-num text-[#0A6649] dark:text-[#08C99B] font-bold">
                      {closing.cardSales.toFixed(2)}
                    </td>
                    <td className="p-3.5 font-mono-num font-extrabold text-[#064E3B] dark:text-white">
                      {closing.totalSales.toFixed(2)}
                    </td>
                    <td className="p-3.5 font-mono-num text-rose-600 dark:text-rose-400">
                      {closing.expenses.toFixed(2)}
                    </td>
                    <td className="p-3.5 font-mono-num text-[#0E7C5B] dark:text-[#6FD3AE] font-bold">
                      {closing.remainingInBox.toFixed(2)}
                    </td>
                    <td className="p-3.5 font-mono-num text-[#0A6649] dark:text-[#08C99B] font-bold">
                      {closing.netPeriod.toFixed(2)}
                    </td>
                    <td className="p-3.5">
                      <StatusBadge variant={st.variant}>{st.label}</StatusBadge>
                    </td>
                  </tr>
                );
              })}
            </tbody>

            {/* MANDATORY BOTTOM SUMMARY TOTALS BAR */}
            <tfoot className="bg-[#DFF5EA] dark:bg-[#053F30] border-t-2 border-[#CDEBDD] dark:border-[#1F5C46] font-mono-num text-xs sm:text-sm font-bold">
              <tr>
                <td colSpan={4} className="p-4 text-[#064E3B] dark:text-white font-sans font-extrabold">
                  {tr(
                    `المجموع الكلي (${filtered.length} وردية معروضة):`,
                    `Grand Total (${filtered.length} shifts shown):`,
                    `کل میزان (${filtered.length} شفٹس):`
                  )}
                </td>
                <td className="p-4 text-[#0E7C5B] dark:text-[#6FD3AE] font-extrabold">
                  {totalCash.toFixed(2)}
                </td>
                <td className="p-4 text-[#0A6649] dark:text-[#08C99B] font-extrabold">
                  {totalCard.toFixed(2)}
                </td>
                <td className="p-4 text-[#064E3B] dark:text-white font-extrabold text-sm">
                  {totalSales.toFixed(2)}
                </td>
                <td className="p-4 text-rose-600 dark:text-rose-400 font-extrabold">
                  {totalExpenses.toFixed(2)}
                </td>
                <td className="p-4 text-[#0E7C5B] dark:text-[#6FD3AE] font-extrabold">
                  {totalRemainingInBox.toFixed(2)}
                </td>
                <td className="p-4 text-[#0A6649] dark:text-[#08C99B] font-extrabold text-sm">
                  {totalNetPeriod.toFixed(2)}
                </td>
                <td className="p-4 font-sans text-xs text-slate-500 dark:text-slate-400">
                  {currency}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        {filtered.length === 0 && (
          <div className="py-12 text-center text-xs text-slate-400">
            {tr(
              'لا توجد سجلات مطابقة لمعايير البحث في التقارير.',
              'No shift records match the selected filters.',
              'منتخب فلٹرز کے مطابق کوئی ریکارڈ نہیں ملا۔'
            )}
          </div>
        )}
      </div>

      {/* Summary Stat Cards Below Table */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 no-print">
        <div className="p-3.5 rounded-2xl bg-white dark:bg-[#0A5C44] border border-[#CDEBDD] dark:border-[#1F5C46] text-center shadow-xs">
          <span className="text-[11px] text-slate-500 dark:text-slate-400 font-bold block mb-1">
            {tr('مجموع النقد', 'Total Cash', 'کل نقد')}
          </span>
          <span className="font-mono-num font-extrabold text-[#0E7C5B] dark:text-[#6FD3AE] text-sm">
            {formatCurrency(totalCash, currency, language)}
          </span>
        </div>

        <div className="p-3.5 rounded-2xl bg-white dark:bg-[#0A5C44] border border-[#CDEBDD] dark:border-[#1F5C46] text-center shadow-xs">
          <span className="text-[11px] text-slate-500 dark:text-slate-400 font-bold block mb-1">
            {tr('مجموع الشبكة', 'Total Card', 'کل کارڈ')}
          </span>
          <span className="font-mono-num font-extrabold text-[#0A6649] dark:text-[#08C99B] text-sm">
            {formatCurrency(totalCard, currency, language)}
          </span>
        </div>

        <div className="p-3.5 rounded-2xl bg-[#0E7C5B]/8 dark:bg-[#0E7C5B]/15 border border-[#0E7C5B]/25 text-center shadow-xs">
          <span className="text-[11px] text-[#0E7C5B] dark:text-[#6FD3AE] font-bold block mb-1">
            {tr('مجموع المبيعات', 'Total Sales', 'کل فروخت')}
          </span>
          <span className="font-mono-num font-extrabold text-[#064E3B] dark:text-white text-base">
            {formatCurrency(totalSales, currency, language)}
          </span>
        </div>

        <div className="p-3.5 rounded-2xl bg-white dark:bg-[#0A5C44] border border-[#CDEBDD] dark:border-[#1F5C46] text-center shadow-xs">
          <span className="text-[11px] text-slate-500 dark:text-slate-400 font-bold block mb-1">
            {tr('مجموع المشتريات', 'Total Expenses', 'کل اخراجات')}
          </span>
          <span className="font-mono-num font-extrabold text-rose-600 dark:text-rose-400 text-sm">
            {formatCurrency(totalExpenses, currency, language)}
          </span>
        </div>

        <div className="p-3.5 rounded-2xl bg-[#0E7C5B]/8 dark:bg-[#0E7C5B]/15 border border-[#0E7C5B]/25 text-center shadow-xs">
          <span className="text-[11px] text-[#0E7C5B] dark:text-[#6FD3AE] font-bold block mb-1">
            {tr('باقي الصناديق', 'Cash in Drawers', 'باقی کیش باکس')}
          </span>
          <span className="font-mono-num font-extrabold text-[#0E7C5B] dark:text-[#6FD3AE] text-sm">
            {formatCurrency(totalRemainingInBox, currency, language)}
          </span>
        </div>

        <div className="p-3.5 rounded-2xl bg-[#08C99B]/10 dark:bg-[#08C99B]/15 border border-[#08C99B]/30 text-center shadow-xs">
          <span className="text-[11px] text-[#0A6649] dark:text-[#08C99B] font-bold block mb-1">
            {tr('صافي الفترات', 'Total Net', 'کل خالص')}
          </span>
          <span className="font-mono-num font-extrabold text-[#0A6649] dark:text-[#08C99B] text-base">
            {formatCurrency(totalNetPeriod, currency, language)}
          </span>
        </div>
      </div>
      </>
      )}
    </div>
  );
};
