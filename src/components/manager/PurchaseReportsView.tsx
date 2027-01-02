import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth, type PurchaseArchiveKnownData } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import type { Purchase, PurchaseArchiveRecord, PurchaseLineItem, Supplier } from '../../types';
import { formatCurrency } from '../../utils/accounting';
import { normalizeToIsoTimestamp } from '../../utils/subscription';
import { downloadXlsxBytes } from '../../services/excelReportService';
import { copyGoogleDriveUrl, openGoogleDriveUrl } from '../../services/driveService';
import {
  isPurchaseArchiveCurrent,
  purchaseNeedsDetailsPresenceCheck,
  purgeArchivedPurchasesBulk,
  selectPurgeablePurchases,
  summarizeBulkPurgeSkips,
  type BulkPurgeOutcome,
} from '../../services/archiveSyncService';
import { classifyArchiveFailure } from '../../services/archiveFailure';
import {
  computePurchaseReport,
  DEFAULT_PURCHASE_REPORT_FILTERS,
  downloadPdfBytes,
  EnrichedPurchaseInvoice,
  fetchOrganizationPurchasesForReport,
  fetchOrganizationSuppliersForReport,
  fetchPurchaseDetailsPresence,
  fetchPurchaseItemsForInvoice,
  generatePurchaseReportExcel,
  generatePurchaseReportPdf,
  loadAllInvoiceItemsForExport,
  PurchaseReportDatePreset,
  PurchaseReportFilters,
} from '../../services/purchaseReportService';
import {
  deletePurchaseInvoice,
  updatePurchaseInvoice,
} from '../../services/purchaseService';
import {
  AlertCircle,
  BarChart3,
  Building2,
  ChevronDown,
  ChevronUp,
  CloudUpload,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  GitBranch,
  Lock,
  Paperclip,
  Pencil,
  Percent,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  Tag,
  Trash2,
  Truck,
  X,
} from 'lucide-react';

const DATE_PRESETS: ReadonlyArray<{
  id: PurchaseReportDatePreset;
  ar: string;
  en: string;
  ur: string;
}> = [
  { id: 'all', ar: 'كافة الفترات', en: 'All Periods', ur: 'تمام ادوار' },
  { id: 'today', ar: 'اليوم', en: 'Today', ur: 'آج' },
  { id: 'week', ar: 'آخر 7 أيام', en: 'Last 7 Days', ur: 'گزشتہ 7 دن' },
  { id: 'month', ar: 'الشهر الحالي', en: 'This Month', ur: 'موجودہ مہینہ' },
  { id: 'year', ar: 'السنة الحالية', en: 'This Year', ur: 'موجودہ سال' },
  { id: 'custom', ar: 'تخصيص تاريخ', en: 'Custom Date', ur: 'مخصوص تاریخ' },
];

export interface PurchaseReportsNavigationFocus {
  purchaseId?: string;
  branchId?: string;
  nonce: number;
}

export interface PurchaseReportsViewProps {
  navigationFocus?: PurchaseReportsNavigationFocus | null;
}

export const PurchaseReportsView: React.FC<PurchaseReportsViewProps> = ({ navigationFocus }) => {
  const {
    userProfile,
    currentOrg,
    branches,
    purchaseArchives,
    loadAllArchives,
    archivePurchaseToDrive,
    archivePendingPurchasesToDrive,
    downloadArchivedPurchaseExcelFromDrive,
    purgeArchivedPurchaseDetails,
    fetchArchivedPurchaseItemsFromDrive,
  } = useAuth();
  const { language, tr } = useLanguage();
  const currency = currentOrg?.currency || 'SAR';
  const isManager = userProfile?.role === 'manager' && userProfile?.isActive === true;
  const appliedFocusNonceRef = useRef<number | null>(null);

  // Pending-archival counts need the full archive history, not just the
  // recent window kept by the live listener.
  useEffect(() => {
    void loadAllArchives('purchase').catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [hasLoadedOnce, setHasLoadedOnce] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [filters, setFilters] = useState<PurchaseReportFilters>(DEFAULT_PURCHASE_REPORT_FILTERS);

  const [expandedInvoiceId, setExpandedInvoiceId] = useState<string | null>(null);
  const [itemsCache, setItemsCache] = useState<Record<string, PurchaseLineItem[]>>({});
  const [loadingItemsId, setLoadingItemsId] = useState<string | null>(null);

  const [archiveBusyId, setArchiveBusyId] = useState<string | null>(null);
  // Last archival failure per invoice, shown inside its card (the top
  // feedback banner is easy to miss on mobile). Falls back to the stored
  // archiveError so an old «فشل الأرشفة» badge also explains itself.
  const [archiveErrorById, setArchiveErrorById] = useState<Record<string, string>>({});
  const [batchArchiveLoading, setBatchArchiveLoading] = useState(false);
  const [batchArchiveProgress, setBatchArchiveProgress] = useState<{ done: number; total: number } | null>(null);
  const [archiveFeedback, setArchiveFeedback] = useState<{
    type: 'success' | 'warning' | 'error';
    message: string;
  } | null>(null);

  const [editingPurchase, setEditingPurchase] = useState<Purchase | null>(null);
  const [editForm, setEditForm] = useState({ invoiceNumber: '', date: '', totalAmount: '' });
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [purgingPurchase, setPurgingPurchase] = useState<Purchase | null>(null);
  const [purgeBusy, setPurgeBusy] = useState(false);
  const [purgeError, setPurgeError] = useState<string | null>(null);
  // Bulk purge («حذف تفاصيل الكل»): ids already purged (or found already
  // purged) in this session leave the eligible count so a re-run does not
  // re-read their Drive files and item subcollections for nothing.
  const [bulkPurgeOpen, setBulkPurgeOpen] = useState(false);
  const [bulkPurgeBusy, setBulkPurgeBusy] = useState(false);
  const [bulkPurgeProgress, setBulkPurgeProgress] = useState<{
    done: number;
    total: number;
    succeeded: number;
    skipped: number;
  } | null>(null);
  const [bulkPurgeResult, setBulkPurgeResult] = useState<BulkPurgeOutcome | null>(null);
  const [purgedIds, setPurgedIds] = useState<Record<string, boolean>>({});
  // Which archived invoices still have item documents in the database.
  // Invoices purged before the `items: []` marker existed look identical
  // to unpurged ones in the loaded summaries, so presence is checked
  // once (limit(1) per invoice, session-cached) before counting them.
  const [detailsPresence, setDetailsPresence] = useState<Record<string, boolean>>({});
  const [detailsPresenceChecking, setDetailsPresenceChecking] = useState(false);
  const detailsPresenceCheckedRef = useRef<Set<string>>(new Set());
  const bulkPurgeStopRef = useRef(false);
  const [driveSyncedIds, setDriveSyncedIds] = useState<Record<string, boolean>>({});
  const [deletingPurchase, setDeletingPurchase] = useState<Purchase | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [exportingExcel, setExportingExcel] = useState<boolean>(false);
  const [exportingPdf, setExportingPdf] = useState<boolean>(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const formatPaymentMethod = useCallback(
    (inv: EnrichedPurchaseInvoice): string => {
      if (language === 'ar') return inv.paymentMethodLabel;
      const pm = inv.purchase.paymentMethod;
      if (pm === 'cash') return tr('نقدي', 'Cash', 'نقد');
      if (pm === 'transfer') return tr('تحويل بنكي', 'Bank Transfer', 'بینک ٹرانسفر');
      if (pm === 'credit') return tr('آجل', 'Credit', 'ادھار');
      if (pm === 'card') return tr('بطاقة / شبكة', 'Card / POS', 'کارڈ / پی او ایس');
      return inv.paymentMethodLabel;
    },
    [language, tr]
  );

  const localizedPeriodLabel = useMemo(() => {
    if (language === 'ar') return reportPeriodFallback();
    function reportPeriodFallback() {
      return DATE_PRESETS.find((p) => p.id === filters.datePreset)?.ar || 'كافة الفترات';
    }
    if (filters.datePreset === 'custom') {
      if (filters.fromDate && filters.toDate) return `${filters.fromDate} → ${filters.toDate}`;
      if (filters.fromDate) return `${tr('من', 'From', 'از')} ${filters.fromDate}`;
      if (filters.toDate) return `${tr('حتى', 'Until', 'تک')} ${filters.toDate}`;
    }
    const preset = DATE_PRESETS.find((p) => p.id === filters.datePreset);
    return preset ? tr(preset.ar, preset.en, preset.ur) : tr('كافة الفترات', 'All Periods', 'تمام ادوار');
  }, [language, filters.datePreset, filters.fromDate, filters.toDate, tr]);

  const loadData = useCallback(async () => {
    if (!isManager || !userProfile || !currentOrg?.id) return;
    setLoading(true);
    setLoadError(null);
    setExportError(null);
    try {
      const [fetchedPurchases, fetchedSuppliers] = await Promise.all([
        fetchOrganizationPurchasesForReport(userProfile, currentOrg.id),
        fetchOrganizationSuppliersForReport(userProfile, currentOrg.id),
      ]);
      setPurchases(fetchedPurchases);
      setSuppliers(fetchedSuppliers);
      setItemsCache({});
      setExpandedInvoiceId(null);
    } catch (err: any) {
      setLoadError(
        err?.message ||
          tr(
            'تعذر تحميل بيانات تقارير المشتريات.',
            'Failed to load purchase report data.',
            'خریداری کی رپورٹس کا ڈیٹا لوڈ نہیں ہو سکا۔'
          )
      );
    } finally {
      setLoading(false);
      setHasLoadedOnce(true);
    }
  }, [isManager, userProfile?.uid, userProfile?.orgId, userProfile?.role, currentOrg?.id, tr]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!navigationFocus || !hasLoadedOnce || loading) return;
    if (appliedFocusNonceRef.current === navigationFocus.nonce) return;

    const targetBranchId = navigationFocus.branchId?.trim();
    const targetPurchaseId = navigationFocus.purchaseId?.trim();
    const matchedBranch = targetBranchId
      ? branches.find((b) => b.id === targetBranchId)
      : undefined;
    const matchedPurchase = targetPurchaseId
      ? purchases.find((p) => p.id === targetPurchaseId)
      : undefined;

    appliedFocusNonceRef.current = navigationFocus.nonce;

    if (matchedBranch || matchedPurchase) {
      setFilters((prev) => ({
        ...DEFAULT_PURCHASE_REPORT_FILTERS,
        branchId: matchedBranch ? matchedBranch.id : prev.branchId,
      }));
    }

    if (matchedPurchase) {
      setExpandedInvoiceId(matchedPurchase.id);
      if (itemsCache[matchedPurchase.id] === undefined) {
        setLoadingItemsId(matchedPurchase.id);
        void loadInvoiceItems(matchedPurchase)
          .then((items) => {
            setItemsCache((prev) => ({ ...prev, [matchedPurchase.id]: items }));
          })
          .finally(() => {
            setLoadingItemsId((cur) => (cur === matchedPurchase.id ? null : cur));
          });
      }
    }
  }, [navigationFocus, hasLoadedOnce, loading, branches, purchases, itemsCache]);

  const report = useMemo(
    () =>
      computePurchaseReport({
        purchases,
        branches,
        suppliers,
        filters,
        itemsByPurchaseId: itemsCache,
      }),
    [purchases, branches, suppliers, filters, itemsCache]
  );

  const purchaseArchiveMap = useMemo(
    () => new Map<string, PurchaseArchiveRecord>(purchaseArchives.map((a) => [a.purchaseId, a])),
    [purchaseArchives]
  );

  // Everything the reports screen already loaded for an invoice, passed to
  // archiving so it does not re-read those docs from Firestore per invoice
  // (daily free read quota). knownArchive null = no archive record yet.
  const knownArchiveDataFor = useCallback(
    (purchase: Purchase): PurchaseArchiveKnownData => ({
      knownPurchase: purchase,
      knownArchive: purchaseArchiveMap.get(purchase.id) ?? null,
      knownBranch: branches.find(
        (b) => b.id === purchase.branchId && b.orgId === purchase.orgId
      ),
      knownItems: itemsCache[purchase.id],
    }),
    [purchaseArchiveMap, branches, itemsCache]
  );

  const needsPurchaseArchive = useCallback(
    (purchase: Purchase) => {
      const arch = purchaseArchiveMap.get(purchase.id);
      return (
        !arch ||
        arch.archiveStatus !== 'archived' ||
        normalizeToIsoTimestamp(arch.sourceUpdatedAt) !==
          normalizeToIsoTimestamp(purchase.updatedAt)
      );
    },
    [purchaseArchiveMap]
  );

  const pendingArchivePurchases = useMemo(
    () => purchases.filter((purchase) => needsPurchaseArchive(purchase)),
    [purchases, needsPurchaseArchive]
  );

  // Invoices whose Drive archive matches their current version AND whose
  // details are still in the database: the only ones eligible for
  // purging details, one by one or all at once. Already-purged invoices
  // (marker or empty items subcollection) never inflate the count.
  const purgeablePurchases = useMemo(
    () =>
      selectPurgeablePurchases(purchases, purchaseArchiveMap, detailsPresence).filter(
        (purchase) => !purgedIds[purchase.id]
      ),
    [purchases, purchaseArchiveMap, detailsPresence, purgedIds]
  );

  const uncheckedDetailsIds = useMemo(
    () =>
      purchases
        .filter(
          (purchase) =>
            purchaseNeedsDetailsPresenceCheck(
              purchase,
              purchaseArchiveMap.get(purchase.id)
            ) && detailsPresence[purchase.id] === undefined
        )
        .map((purchase) => purchase.id),
    [purchases, purchaseArchiveMap, detailsPresence]
  );

  useEffect(() => {
    if (!currentOrg?.id || uncheckedDetailsIds.length === 0) return;
    const toCheck = uncheckedDetailsIds.filter(
      (id) => !detailsPresenceCheckedRef.current.has(id)
    );
    if (toCheck.length === 0) return;
    toCheck.forEach((id) => detailsPresenceCheckedRef.current.add(id));
    let cancelled = false;
    setDetailsPresenceChecking(true);
    void fetchPurchaseDetailsPresence(toCheck, currentOrg.id)
      .then(({ presence }) => {
        if (!cancelled) {
          setDetailsPresence((prev) => ({ ...prev, ...presence }));
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setDetailsPresenceChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentOrg?.id, uncheckedDetailsIds]);

  const getPurchaseArchiveBadge = (purchase: Purchase) => {
    const arch = purchaseArchiveMap.get(purchase.id);
    if (!arch || arch.archiveStatus === 'pending_drive_sync') {
      return {
        label: tr('بانتظار الأرشفة', 'Pending archival', 'آرکائیو زیر التواء'),
        class:
          'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30',
      };
    }
    if (
      arch.archiveStatus === 'archived' &&
      normalizeToIsoTimestamp(arch.sourceUpdatedAt) ===
        normalizeToIsoTimestamp(purchase.updatedAt)
    ) {
      return {
        label: tr(
          `مؤرشف v${arch.driveRevision || 1}`,
          `Archived v${arch.driveRevision || 1}`,
          `آرکائیو شدہ v${arch.driveRevision || 1}`
        ),
        class: 'bg-[#08C99B]/10 text-[#0A6649] dark:text-[#08C99B] border-[#08C99B]/30',
      };
    }
    if (arch.archiveStatus === 'failed') {
      return {
        label: tr('فشل الأرشفة', 'Archival failed', 'آرکائیو ناکام'),
        class: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30',
      };
    }
    return {
      label: tr('يحتاج إعادة أرشفة', 'Needs re-archival', 'دوبارہ آرکائیو درکار'),
      class: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30',
    };
  };

  const getArchiveFailureText = (purchase: Purchase): string | null => {
    const local = archiveErrorById[purchase.id];
    const arch = purchaseArchiveMap.get(purchase.id);
    const raw = local || (arch?.archiveStatus === 'failed' ? arch.archiveError : null);
    if (!raw) return null;
    const desc = classifyArchiveFailure(raw);
    return tr(desc.ar, desc.en, desc.ur);
  };

  const handleArchiveSinglePurchase = async (purchaseId: string) => {
    setArchiveBusyId(purchaseId);
    setArchiveFeedback(null);
    setArchiveErrorById((prev) => {
      const next = { ...prev };
      delete next[purchaseId];
      return next;
    });
    try {
      const knownPurchase = purchases.find((p) => p.id === purchaseId);
      const saved = await archivePurchaseToDrive(purchaseId, {
        interactiveAuthIfNeeded: true,
        ...(knownPurchase ? knownArchiveDataFor(knownPurchase) : {}),
      });
      setArchiveFeedback({
        type: 'success',
        message: tr(
          `تمت أرشفة فاتورة المشتريات في Google Drive والتحقق منها (${saved.driveExcelFileName || ''}) وحُذفت أصنافها من القاعدة تلقائيًا وبقي الملخص.`,
          `Purchase invoice archived and verified in Google Drive (${saved.driveExcelFileName || ''}); items purged automatically, summary remains.`,
          'خریداری انوائس Google Drive میں کامیابی سے آرکائیو ہو گئی۔'
        ),
      });
    } catch (err: any) {
      const desc = classifyArchiveFailure(err);
      setArchiveErrorById((prev) => ({ ...prev, [purchaseId]: desc.raw || desc.ar }));
      setArchiveFeedback({
        type: 'error',
        message: tr(desc.ar, desc.en, desc.ur),
      });
    } finally {
      setArchiveBusyId(null);
    }
  };

  const handleBatchArchivePurchases = async () => {
    if (batchArchiveLoading || pendingArchivePurchases.length === 0) return;
    setBatchArchiveLoading(true);
    setBatchArchiveProgress({ done: 0, total: pendingArchivePurchases.length });
    setArchiveFeedback(null);
    try {
      const result = await archivePendingPurchasesToDrive(
        pendingArchivePurchases.map((purchase) => purchase.id),
        {
          onProgress: (done, total) => setBatchArchiveProgress({ done, total }),
          knownByPurchaseId: Object.fromEntries(
            pendingArchivePurchases.map((purchase) => [
              purchase.id,
              knownArchiveDataFor(purchase),
            ])
          ),
        }
      );
      if (result.failed.length === 0) {
        setArchiveFeedback({
          type: 'success',
          message: tr(
            `تمت أرشفة (${result.succeeded.length}) فاتورة مشتريات في Google Drive وحُذفت تفاصيلها تلقائيًا وبقيت الملخصات.`,
            `Successfully archived (${result.succeeded.length}) purchase invoice(s) to Google Drive; details purged automatically, summaries remain.`,
            `(${result.succeeded.length}) خریداری انوائسز کامیابی سے آرکائیو ہو گئیں۔`
          ),
        });
      } else {
        setArchiveFeedback({
          type: 'warning',
          message: tr(
            `تمت أرشفة (${result.succeeded.length}) فواتير، وفشل (${result.failed.length}). ${classifyArchiveFailure(result.failed[0].error).ar}`,
            `Archived (${result.succeeded.length}) invoice(s), failed (${result.failed.length}): ${result.failed[0].error}`,
            `(${result.succeeded.length}) آرکائیو ہو گئیں، (${result.failed.length}) ناکام: ${result.failed[0].error}`
          ),
        });
      }
    } catch (err: any) {
      setArchiveFeedback({
        type: 'error',
        message: err?.message || tr('فشل أرشفة المشتريات.', 'Purchase archival failed.', 'خریداری آرکائیو ناکام ہو گئی۔'),
      });
    } finally {
      setBatchArchiveLoading(false);
      setBatchArchiveProgress(null);
    }
  };

  const handleDownloadArchivedPurchase = async (purchaseId: string) => {
    setArchiveBusyId(purchaseId);
    setArchiveFeedback(null);
    try {
      const downloaded = await downloadArchivedPurchaseExcelFromDrive(purchaseId);
      setArchiveFeedback({
        type: 'success',
        message: tr(
          `تم تنزيل ملف الأرشيف (${downloaded.fileName}) من Google Drive.`,
          `Archived file (${downloaded.fileName}) downloaded from Google Drive.`,
          `آرکائیو فائل (${downloaded.fileName}) ڈاؤن لوڈ ہو گئی۔`
        ),
      });
    } catch (err: any) {
      setArchiveFeedback({
        type: 'error',
        message:
          err?.message ||
          tr(
            'تعذر تنزيل ملف الأرشيف من Google Drive.',
            'Failed to download archived file from Google Drive.',
            'آرکائیو فائل ڈاؤن لوڈ نہیں ہو سکی۔'
          ),
      });
    } finally {
      setArchiveBusyId(null);
    }
  };

  const openEditPurchase = (purchase: Purchase) => {
    setEditingPurchase(purchase);
    setEditForm({
      invoiceNumber: purchase.invoiceNumber || '',
      date: purchase.date || '',
      totalAmount: String(purchase.totalAmount ?? ''),
    });
    setEditError(null);
  };

  const handleSubmitEditPurchase = async () => {
    if (!editingPurchase || editBusy) return;
    setEditBusy(true);
    setEditError(null);
    try {
      const result = await updatePurchaseInvoice({
        userProfile,
        purchase: editingPurchase,
        invoiceNumber: editForm.invoiceNumber,
        date: editForm.date,
        totalAmount: editForm.totalAmount,
        currency,
      });
      setPurchases((prev) =>
        prev.map((p) => (p.id === result.updatedPurchase.id ? result.updatedPurchase : p))
      );
      const wasArchived = purchaseArchiveMap.has(editingPurchase.id);
      setEditingPurchase(null);
      setArchiveFeedback({
        type: 'success',
        message: wasArchived
          ? tr(
              'تم تعديل الفاتورة. صارت تحتاج إعادة أرشفة في Google Drive.',
              'Invoice updated. It now needs re-archival to Google Drive.',
              'انوائس اپ ڈیٹ ہو گئی۔ اب اسے دوبارہ آرکائیو کرنا ہوگا۔'
            )
          : tr('تم تعديل الفاتورة بنجاح.', 'Invoice updated successfully.', 'انوائس کامیابی سے اپ ڈیٹ ہو گئی۔'),
      });
    } catch (err: any) {
      setEditError(
        err?.message ||
          tr('فشل تعديل الفاتورة.', 'Failed to update the invoice.', 'انوائس اپ ڈیٹ نہیں ہو سکی۔')
      );
    } finally {
      setEditBusy(false);
    }
  };

  const handleConfirmDeletePurchase = async () => {
    if (!deletingPurchase || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await deletePurchaseInvoice({
        userProfile,
        purchase: deletingPurchase,
        hasArchiveRecord: purchaseArchiveMap.has(deletingPurchase.id),
        knownItemIds: itemsCache[deletingPurchase.id]?.map((i) => i.id),
        knownAttachmentIds: deletingPurchase.attachmentIds,
        currency,
      });
      setPurchases((prev) => prev.filter((p) => p.id !== deletingPurchase.id));
      setItemsCache((prev) => {
        const next = { ...prev };
        delete next[deletingPurchase.id];
        return next;
      });
      if (expandedInvoiceId === deletingPurchase.id) setExpandedInvoiceId(null);
      setDeletingPurchase(null);
      setArchiveFeedback({
        type: 'success',
        message: tr(
          'تم حذف الفاتورة وأصنافها بنجاح.',
          'Invoice and its items deleted successfully.',
          'انوائس اور اس کی اشیاء حذف ہو گئیں۔'
        ),
      });
    } catch (err: any) {
      setDeleteError(
        err?.message ||
          tr('فشل حذف الفاتورة.', 'Failed to delete the invoice.', 'انوائس حذف نہیں ہو سکی۔')
      );
    } finally {
      setDeleteBusy(false);
    }
  };

  const hasActiveFilters = useMemo(
    () =>
      filters.datePreset !== 'all' ||
      filters.branchId !== 'all' ||
      filters.supplierId !== 'all' ||
      filters.searchQuery.trim() !== '',
    [filters]
  );

  const resetFilters = () => {
    setFilters(DEFAULT_PURCHASE_REPORT_FILTERS);
  };


  // Items come from Firestore first; when they were purged after archival,
  // sync them back from the verified Drive archive for display.
  const loadInvoiceItems = useCallback(
    async (purchase: Purchase): Promise<PurchaseLineItem[]> => {
      const items = await fetchPurchaseItemsForInvoice(purchase);
      if (
        items.length === 0 &&
        isPurchaseArchiveCurrent(purchase, purchaseArchiveMap.get(purchase.id))
      ) {
        const synced = await fetchArchivedPurchaseItemsFromDrive(purchase.id);
        if (synced.length > 0) {
          setDriveSyncedIds((prev) => ({ ...prev, [purchase.id]: true }));
        }
        return synced;
      }
      return items;
    },
    [purchaseArchiveMap, fetchArchivedPurchaseItemsFromDrive]
  );

  const handleConfirmPurgePurchase = async () => {
    if (!purgingPurchase || purgeBusy) return;
    setPurgeBusy(true);
    setPurgeError(null);
    try {
      const result = await purgeArchivedPurchaseDetails(purgingPurchase.id, {
        knownPurchase: purgingPurchase,
        knownArchive: purchaseArchiveMap.get(purgingPurchase.id) ?? null,
      });
      setPurchases((prev) =>
        prev.map((p) => (p.id === purgingPurchase.id ? { ...p, items: [] } : p))
      );
      setItemsCache((prev) => {
        const next = { ...prev };
        delete next[purgingPurchase.id];
        return next;
      });
      setPurgedIds((prev) => ({ ...prev, [purgingPurchase.id]: true }));
      setPurgingPurchase(null);
      setArchiveFeedback({
        type: 'success',
        message: tr(
          `تم التحقق من ملف Drive وحذف (${result.deletedItems}) صنف من قاعدة البيانات. ملخص الفاتورة والمجاميع باقية، والأصناف تظهر بالمزامنة من Drive عند فتح التفاصيل.`,
          `Drive file verified and (${result.deletedItems}) item(s) deleted from the database. The invoice summary and totals remain; items sync back from Drive when details open.`,
          'Drive فائل کی تصدیق ہو گئی اور اشیاء ڈیٹا بیس سے حذف ہو گئیں۔ خلاصہ اور مجموعے باقی ہیں۔'
        ),
      });
    } catch (err: any) {
      setPurgeError(
        err?.message ||
          tr('تعذر حذف التفاصيل بعد الأرشفة.', 'Could not purge archived details.', 'آرکائیو کے بعد تفصیل حذف نہیں ہو سکی۔')
      );
    } finally {
      setPurgeBusy(false);
    }
  };

  const handleConfirmBulkPurge = async () => {
    if (bulkPurgeBusy || purgeablePurchases.length === 0) return;
    const targets = [...purgeablePurchases];
    bulkPurgeStopRef.current = false;
    setBulkPurgeBusy(true);
    setBulkPurgeResult(null);
    setBulkPurgeProgress({ done: 0, total: targets.length, succeeded: 0, skipped: 0 });
    try {
      const outcome = await purgeArchivedPurchasesBulk(
        targets.map((purchase) => purchase.id),
        async (purchaseId) => {
          const purchase = targets.find((candidate) => candidate.id === purchaseId)!;
          return purgeArchivedPurchaseDetails(purchaseId, {
            knownPurchase: purchase,
            knownArchive: purchaseArchiveMap.get(purchaseId) ?? null,
          });
        },
        {
          shouldStop: () => bulkPurgeStopRef.current,
          onProgress: (done, total, partial) =>
            setBulkPurgeProgress({
              done,
              total,
              succeeded: partial.succeeded.length,
              skipped: partial.skipped.length,
            }),
        }
      );
      const succeededIds = new Set(outcome.succeeded.map((entry) => entry.purchaseId));
      // Already-purged invoices leave the eligible count too: retrying
      // them would only re-read Drive and Firestore for the same answer.
      const alreadyPurgedIds = outcome.skipped
        .filter((entry) => entry.reason.includes('لا توجد أصناف'))
        .map((entry) => entry.purchaseId);
      setPurgedIds((prev) => {
        const next = { ...prev };
        succeededIds.forEach((id) => { next[id] = true; });
        alreadyPurgedIds.forEach((id) => { next[id] = true; });
        return next;
      });
      if (succeededIds.size > 0) {
        setPurchases((prev) =>
          prev.map((purchase) =>
            succeededIds.has(purchase.id) ? { ...purchase, items: [] } : purchase
          )
        );
        setItemsCache((prev) => {
          const next = { ...prev };
          succeededIds.forEach((id) => { delete next[id]; });
          return next;
        });
      }
      setBulkPurgeResult(outcome);
      const deletedItems = outcome.succeeded.reduce(
        (sum, entry) => sum + entry.deletedItems,
        0
      );
      setArchiveFeedback({
        type: outcome.skipped.length === 0 && !outcome.stopped ? 'success' : 'warning',
        message: tr(
          `حذف تفاصيل الكل: نجحت (${outcome.succeeded.length}) فاتورة وحُذف (${deletedItems}) صنف، منها (${outcome.succeeded.filter((e) => e.repaired).length}) أُعيدت أرشفتها لإصلاح نسخة Drive قبل الحذف، وتُخطيت (${outcome.skipped.length}) فاتورة${outcome.stopped ? '، وأُوقف قبل الباقي' : ''}. ملخصات الفواتير والمجاميع باقية.`,
          `Bulk purge: (${outcome.succeeded.length}) invoice(s) purged, (${deletedItems}) item(s) deleted, (${outcome.skipped.length}) skipped${outcome.stopped ? ', stopped before the rest' : ''}. Summaries and totals remain.`,
          `سب کی تفصیل حذف: (${outcome.succeeded.length}) کامیاب، (${outcome.skipped.length}) چھوڑی گئیں۔ خلاصے اور مجموعے باقی ہیں۔`
        ),
      });
    } finally {
      setBulkPurgeBusy(false);
      setBulkPurgeProgress(null);
    }
  };

  const handleToggleInvoiceDetails = async (inv: EnrichedPurchaseInvoice) => {
    if (expandedInvoiceId === inv.id) {
      setExpandedInvoiceId(null);
      return;
    }
    setExpandedInvoiceId(inv.id);

    if (itemsCache[inv.id] === undefined) {
      setLoadingItemsId(inv.id);
      try {
        const items = await loadInvoiceItems(inv.purchase);
        setItemsCache((prev) => ({ ...prev, [inv.id]: items }));
      } finally {
        setLoadingItemsId((cur) => (cur === inv.id ? null : cur));
      }
    }
  };

  const handleExportExcel = async () => {
    if (exportingExcel || exportingPdf) return;
    setExportingExcel(true);
    setExportError(null);
    try {
      const fullItemsCache = await loadAllInvoiceItemsForExport(report.invoices, itemsCache);
      for (const inv of report.invoices) {
        if ((fullItemsCache[inv.id] || []).length === 0) {
          fullItemsCache[inv.id] = await loadInvoiceItems(inv.purchase).catch(
            () => fullItemsCache[inv.id] || []
          );
        }
      }
      setItemsCache(fullItemsCache);
      const exportReport = computePurchaseReport({
        purchases,
        branches,
        suppliers,
        filters,
        itemsByPurchaseId: fullItemsCache,
      });
      const { bytes, fileName } = await generatePurchaseReportExcel({
        report: exportReport,
        org: currentOrg,
      });
      downloadXlsxBytes(bytes, fileName);
    } catch (err: any) {
      setExportError(
        err?.message ||
          tr(
            'تعذر تصدير ملف Excel. يرجى المحاولة مرة أخرى.',
            'Failed to export Excel file. Please try again.',
            'Excel فائل ایکسپورٹ نہیں ہو سکی۔ براہِ کرم دوبارہ کوشش کریں۔'
          )
      );
    } finally {
      setExportingExcel(false);
    }
  };

  const handleExportPdf = async () => {
    if (exportingPdf || exportingExcel) return;
    setExportingPdf(true);
    setExportError(null);
    try {
      const fullItemsCache = await loadAllInvoiceItemsForExport(report.invoices, itemsCache);
      // Reports must work on archived data: items purged from Firestore
      // sync back from Drive so PDF/Excel reports stay complete.
      for (const inv of report.invoices) {
        if ((fullItemsCache[inv.id] || []).length === 0) {
          fullItemsCache[inv.id] = await loadInvoiceItems(inv.purchase).catch(
            () => fullItemsCache[inv.id] || []
          );
        }
      }
      setItemsCache(fullItemsCache);
      const exportReport = computePurchaseReport({
        purchases,
        branches,
        suppliers,
        filters,
        itemsByPurchaseId: fullItemsCache,
      });
      const { bytes, fileName } = await generatePurchaseReportPdf({
        report: exportReport,
        org: currentOrg,
      });
      downloadPdfBytes(bytes, fileName);
    } catch (err: any) {
      setExportError(
        err?.message ||
          tr(
            'تعذر تصدير ملف PDF. يرجى المحاولة مرة أخرى.',
            'Failed to export PDF file. Please try again.',
            'PDF فائل ایکسپورٹ نہیں ہو سکی۔ براہِ کرم دوبارہ کوشش کریں۔'
          )
      );
    } finally {
      setExportingPdf(false);
    }
  };

  if (!isManager) {
    return (
      <div className="bg-white dark:bg-[#0A5C44] rounded-2xl border border-[#CDEBDD] dark:border-[#1F5C46] p-8 text-center max-w-2xl mx-auto space-y-3">
        <div className="w-12 h-12 rounded-2xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
          <Lock className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-bold text-[#064E3B] dark:text-white">
          {tr('قسم مخصص لمدير المؤسسة', 'Organization Manager Only', 'صرف ادارے کے مینیجر کے لیے')}
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {tr(
            'تقارير المشتريات التفصيلية متاحة لحساب مدير المؤسسة فقط.',
            'Detailed purchase reports are available exclusively to the Organization Manager account.',
            'تفصیلی خریداری رپورٹس صرف ادارے کے مینیجر اکاؤنٹ کے لیے دستیاب ہیں۔'
          )}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Page Header & Export Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4 no-print">
        <div className="space-y-1">
          {language === 'ar' ? (
            <h2 className="text-xl sm:text-2xl font-extrabold text-[#064E3B] dark:text-white">
              تقارير المشتريات
            </h2>
          ) : (
            <h2 className="text-xl sm:text-2xl font-extrabold text-[#064E3B] dark:text-white">
              {tr('تقارير المشتريات', 'Purchase Reports', 'خریداری کی رپورٹس')}
            </h2>
          )}
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>{currentOrg?.name || tr('المؤسسة', 'Organization', 'ادارہ')}</span>
            <span aria-hidden="true">·</span>
            <span>{language === 'ar' ? report.filterLabels.periodLabel : localizedPeriodLabel}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {language === 'ar'
                ? `${report.summary.invoiceCount} فاتورة مطابقة من أصل ${purchases.length}`
                : language === 'en'
                  ? `${report.summary.invoiceCount} matching invoices of ${purchases.length}`
                  : `${purchases.length} میں سے ${report.summary.invoiceCount} مماثل انوائسز`}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold text-[#064E3B] dark:text-slate-200 bg-white dark:bg-[#0A5C44] border border-[#CDEBDD] dark:border-[#1F5C46] hover:border-[#0E7C5B]/50 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{tr('تحديث', 'Refresh', 'تازہ کریں')}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExportExcel()}
            disabled={loading || exportingExcel || exportingPdf}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold text-[#064E3B] bg-[#08C99B] hover:bg-[#06B48A] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>
              {exportingExcel
                ? tr('جاري التصدير...', 'Exporting...', 'ایکسپورٹ ہو رہا ہے...')
                : tr('تنزيل Excel', 'Download Excel', 'Excel ڈاؤن لوڈ')}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void handleExportPdf()}
            disabled={loading || exportingPdf || exportingExcel}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-[#0E7C5B] hover:bg-[#0A6649] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 shadow-sm shadow-[#0E7C5B]/20"
          >
            <FileText className="w-4 h-4" />
            <span>
              {exportingPdf
                ? tr('جاري التوليد...', 'Generating...', 'تیار ہو رہا ہے...')
                : tr('تنزيل PDF', 'Download PDF', 'PDF ڈاؤن لوڈ')}
            </span>
          </button>
        </div>
      </div>

      {/* Error Alerts */}
      {(loadError || exportError) && (
        <div
          role="alert"
          className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs sm:text-sm flex flex-wrap items-center justify-between gap-3 no-print"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <span>{loadError || exportError}</span>
          </div>
          {loadError && (
            <button
              type="button"
              onClick={() => void loadData()}
              className="px-3.5 py-2 rounded-xl text-xs font-bold bg-rose-600 text-white hover:bg-rose-500 transition-colors whitespace-nowrap"
            >
              {tr('إعادة المحاولة', 'Retry', 'دوبارہ کوشش کریں')}
            </button>
          )}
        </div>
      )}

      {/* Pending Drive Archival Banner (Manager only, mirroring closings) */}
      {pendingArchivePurchases.length > 0 && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex flex-wrap items-center justify-between gap-3 text-xs no-print">
          <div className="flex items-center gap-2.5 text-amber-800 dark:text-amber-200">
            <CloudUpload className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
            <div>
              <span className="font-bold block">
                {tr(
                  `يوجد (${pendingArchivePurchases.length}) فاتورة مشتريات بانتظار الأرشفة أو التحديث في Google Drive`,
                  `(${pendingArchivePurchases.length}) purchase invoice(s) pending archival or update in Google Drive`,
                  `Google Drive میں آرکائیو یا اپ ڈیٹ کے منتظر (${pendingArchivePurchases.length}) خریداری انوائسز موجود ہیں`
                )}
              </span>
              <span className="text-[11px] opacity-85">
                {tr(
                  'يتم توليد ملف Excel لكل فاتورة وتخزينه في مجلد «مشتريات اليوم» بتاريخ الفاتورة، وتبقى الفاتورة الأصلية في النظام.',
                  'An Excel file is generated per invoice and stored in the daily purchases folder; the original invoice stays in the system.',
                  'ہر انوائس کے لیے Excel فائل بنائی جاتی ہے اور اصل انوائس نظام میں رہتی ہے۔'
                )}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleBatchArchivePurchases()}
            disabled={batchArchiveLoading}
            className="px-4 py-2 rounded-xl text-xs font-bold bg-[#0E7C5B] hover:bg-[#0A6649] text-white shadow-sm flex items-center gap-1.5 disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${batchArchiveLoading ? 'animate-spin' : ''}`} />
            <span>
              {batchArchiveLoading
                ? batchArchiveProgress
                  ? tr(
                      `جاري الأرشفة... ${batchArchiveProgress.done} من ${batchArchiveProgress.total}`,
                      `Archiving... ${batchArchiveProgress.done} of ${batchArchiveProgress.total}`,
                      `آرکائیو ہو رہا ہے... ${batchArchiveProgress.done} / ${batchArchiveProgress.total}`
                    )
                  : tr('جاري رفع والتحقق من الملفات...', 'Uploading & verifying files...', 'فائلیں اپ لوڈ اور تصدیق ہو رہی ہیں...')
                : tr('أرشفة الكل في Google Drive', 'Archive All to Google Drive', 'سب کو Google Drive میں آرکائیو کریں')}
            </span>
          </button>
        </div>
      )}

      {/* Bulk purge of archived details (manager only) */}
      {(purgeablePurchases.length > 0 || uncheckedDetailsIds.length > 0) && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex flex-wrap items-center justify-between gap-3 text-xs no-print">
          <div className="flex items-center gap-2.5 text-amber-800 dark:text-amber-200">
            <Trash2 className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
            <div>
              <span className="font-bold block">
                {uncheckedDetailsIds.length > 0
                  ? tr(
                      'جارٍ فحص الفواتير المؤرشفة التي ما تزال تفاصيلها في قاعدة البيانات...',
                      'Checking which archived invoices still have details in the database...',
                      'جانچ جاری ہے کہ کن آرکائیو شدہ انوائسز کی تفصیل اب بھی ڈیٹا بیس میں ہے...'
                    )
                  : tr(
                      `يوجد (${purgeablePurchases.length}) فاتورة مشتريات مؤرشفة في Google Drive يمكن حذف تفاصيلها من قاعدة البيانات`,
                      `(${purgeablePurchases.length}) archived purchase invoice(s) can have their details purged from the database`,
                      `Google Drive میں آرکائیو شدہ (${purgeablePurchases.length}) خریداری انوائسز کی تفصیل ڈیٹا بیس سے حذف ہو سکتی ہے`
                    )}
              </span>
              <span className="text-[11px] opacity-85">
                {tr(
                  'يتحقق البرنامج من ملف Drive وبصمته ومطابقة الأصناف لكل فاتورة قبل حذف أصنافها فقط، وتبقى ملخصات الفواتير والمجاميع، وتظهر الأصناف بالمزامنة من Drive عند فتح التفاصيل.',
                  'Each invoice is verified against its Drive file, hash and items before only its items are deleted; summaries and totals remain, and items sync back from Drive.',
                  'ہر انوائس کی Drive فائل کی تصدیق کے بعد صرف اشیاء حذف ہوں گی؛ خلاصے اور مجموعے باقی رہیں گے۔'
                )}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => { setBulkPurgeResult(null); setBulkPurgeOpen(true); }}
            disabled={bulkPurgeBusy || detailsPresenceChecking || uncheckedDetailsIds.length > 0 || purgeablePurchases.length === 0}
            className="px-4 py-2.5 min-h-[44px] rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white shadow-sm flex items-center gap-1.5 disabled:opacity-50 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>
              {bulkPurgeBusy && bulkPurgeProgress
                ? tr(
                    `جاري التحقق والحذف... ${bulkPurgeProgress.done} من ${bulkPurgeProgress.total}`,
                    `Verifying and purging... ${bulkPurgeProgress.done} of ${bulkPurgeProgress.total}`,
                    `تصدیق اور حذف جاری ہے... ${bulkPurgeProgress.done} / ${bulkPurgeProgress.total}`
                  )
                : tr('حذف تفاصيل الكل من القاعدة', 'Purge All Details from Database', 'سب کی تفصیل ڈیٹا بیس سے حذف کریں')}
            </span>
          </button>
        </div>
      )}

      {archiveFeedback && (
        <div
          role="status"
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-3 no-print ${
            archiveFeedback.type === 'success'
              ? 'bg-[#08C99B]/10 border-[#08C99B]/30 text-[#0A6649] dark:text-[#08C99B]'
              : archiveFeedback.type === 'warning'
                ? 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-400'
          }`}
        >
          <span>{archiveFeedback.message}</span>
          <button
            type="button"
            onClick={() => setArchiveFeedback(null)}
            className="opacity-70 hover:opacity-100 font-bold"
            aria-label={tr('إغلاق', 'Close', 'بند کریں')}
          >
            ×
          </button>
        </div>
      )}

      {/* Filter Toolbar */}
      <section className="bg-white dark:bg-[#0A5C44] rounded-2xl border border-[#CDEBDD] dark:border-[#1F5C46] p-4 sm:p-5 space-y-4 no-print">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-[#DDF3E8] dark:border-[#1F5C46]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400 me-1">
              {tr('الفترة الزمنية:', 'Period:', 'مدت:')}
            </span>
            {DATE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() =>
                  setFilters((prev) => ({
                    ...prev,
                    datePreset: preset.id,
                  }))
                }
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors whitespace-nowrap ${
                  filters.datePreset === preset.id
                    ? 'bg-[#0E7C5B]/12 text-[#0E7C5B] dark:text-[#6FD3AE] border border-[#0E7C5B]/35'
                    : 'bg-[#ECFDF5] dark:bg-[#053F30] text-slate-600 dark:text-slate-300 border border-transparent hover:border-[#CDEBDD] dark:hover:border-[#1F5C46]'
                }`}
              >
                {tr(preset.ar, preset.en, preset.ur)}
              </button>
            ))}
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-[#0E7C5B] dark:hover:text-[#6FD3AE] transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{tr('إعادة ضبط الفلاتر', 'Reset Filters', 'فلٹرز ری سیٹ کریں')}</span>
            </button>
          )}
        </div>

        {/* Custom Date Range + Branch + Supplier + Search */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
          {filters.datePreset === 'custom' && (
            <>
              <div className="lg:col-span-2 space-y-1">
                <label
                  htmlFor="pr-from-date"
                  className="block text-[11px] font-bold text-slate-500 dark:text-slate-400"
                >
                  {tr('من تاريخ', 'From Date', 'تاریخ سے')}
                </label>
                <input
                  id="pr-from-date"
                  type="date"
                  value={filters.fromDate}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, fromDate: e.target.value }))
                  }
                  className="w-full px-3 py-2.5 rounded-xl text-xs font-mono tabular-nums bg-[#ECFDF5] dark:bg-[#053F30] border border-[#CDEBDD] dark:border-[#1F5C46] text-[#064E3B] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0E7C5B]/30 focus:border-[#0E7C5B]"
                />
              </div>
              <div className="lg:col-span-2 space-y-1">
                <label
                  htmlFor="pr-to-date"
                  className="block text-[11px] font-bold text-slate-500 dark:text-slate-400"
                >
                  {tr('إلى تاريخ', 'To Date', 'تاریخ تک')}
                </label>
                <input
                  id="pr-to-date"
                  type="date"
                  value={filters.toDate}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, toDate: e.target.value }))
                  }
                  className="w-full px-3 py-2.5 rounded-xl text-xs font-mono tabular-nums bg-[#ECFDF5] dark:bg-[#053F30] border border-[#CDEBDD] dark:border-[#1F5C46] text-[#064E3B] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0E7C5B]/30 focus:border-[#0E7C5B]"
                />
              </div>
            </>
          )}

          <div className="lg:col-span-3 space-y-1">
            <label
              htmlFor="pr-branch"
              className="block text-[11px] font-bold text-slate-500 dark:text-slate-400"
            >
              {tr('الفرع', 'Branch', 'برانچ')}
            </label>
            <select
              id="pr-branch"
              value={filters.branchId}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, branchId: e.target.value }))
              }
              className="w-full px-3 py-2.5 rounded-xl text-xs font-semibold bg-[#ECFDF5] dark:bg-[#053F30] border border-[#CDEBDD] dark:border-[#1F5C46] text-[#064E3B] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0E7C5B]/30 focus:border-[#0E7C5B]"
            >
              <option value="all">
                {tr('جميع الفروع', 'All Branches', 'تمام برانچز')} ({branches.length})
              </option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} {b.code ? `(${b.code})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div
            className={
              filters.datePreset === 'custom' ? 'lg:col-span-2 space-y-1' : 'lg:col-span-4 space-y-1'
            }
          >
            <label
              htmlFor="pr-supplier"
              className="block text-[11px] font-bold text-slate-500 dark:text-slate-400"
            >
              {tr('المورد', 'Supplier', 'سپلائر')}
            </label>
            <select
              id="pr-supplier"
              value={filters.supplierId}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, supplierId: e.target.value }))
              }
              className="w-full px-3 py-2.5 rounded-xl text-xs font-semibold bg-[#ECFDF5] dark:bg-[#053F30] border border-[#CDEBDD] dark:border-[#1F5C46] text-[#064E3B] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0E7C5B]/30 focus:border-[#0E7C5B]"
            >
              <option value="all">
                {tr('جميع الموردين', 'All Suppliers', 'تمام سپلائرز')} ({suppliers.length})
              </option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {!s.isActive ? ` (${tr('موقوف', 'Inactive', 'غیر فعال')})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div
            className={
              filters.datePreset === 'custom' ? 'lg:col-span-3 space-y-1' : 'lg:col-span-5 space-y-1'
            }
          >
            <label
              htmlFor="pr-search"
              className="block text-[11px] font-bold text-slate-500 dark:text-slate-400"
            >
              {tr(
                'بحث برقم الفاتورة أو المورد',
                'Search by Invoice # or Supplier',
                'انوائس نمبر یا سپلائر سے تلاش کریں'
              )}
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="pr-search"
                type="text"
                value={filters.searchQuery}
                onChange={(e) =>
                  setFilters((prev) => ({ ...prev, searchQuery: e.target.value }))
                }
                placeholder={tr(
                  'ابحث برقم الفاتورة، اسم المورد، الرقم الضريبي، أو ملاحظة...',
                  'Search by invoice number, supplier name, VAT ID, or note...',
                  'انوائس نمبر، سپلائر نام، ٹیکس نمبر یا نوٹ سے تلاش کریں...'
                )}
                className="w-full ps-10 pe-3.5 py-2.5 rounded-xl text-xs bg-[#ECFDF5] dark:bg-[#053F30] border border-[#CDEBDD] dark:border-[#1F5C46] text-[#064E3B] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0E7C5B]/30 focus:border-[#0E7C5B]"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Loading Skeleton */}
      {loading ? (
        <div className="space-y-4" aria-busy="true">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[0, 1, 2, 3].map((k) => (
              <div
                key={k}
                className="h-28 rounded-2xl bg-white dark:bg-[#0A5C44] border border-[#CDEBDD] dark:border-[#1F5C46] animate-pulse"
              />
            ))}
          </div>
          <div className="h-64 rounded-2xl bg-white dark:bg-[#0A5C44] border border-[#CDEBDD] dark:border-[#1F5C46] animate-pulse" />
        </div>
      ) : (
        <>
          {/* 4 Primary KPI Cards */}
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-[#0A5C44] rounded-2xl border border-[#CDEBDD] dark:border-[#1F5C46] p-5 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                <span>{tr('إجمالي قيمة المشتريات', 'Total Purchases Value', 'کل خریداری کی مالیت')}</span>
                <span className="w-8 h-8 rounded-xl bg-[#0E7C5B]/10 text-[#0E7C5B] dark:text-[#6FD3AE] flex items-center justify-center">
                  <BarChart3 className="w-4 h-4" />
                </span>
              </div>
              <div className="text-xl sm:text-2xl font-extrabold text-[#064E3B] dark:text-white font-mono-num">
                {formatCurrency(report.summary.totalAmount, currency, language)}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num">
                {tr('قبل الضريبة:', 'Before VAT:', 'ٹیکس سے پہلے:')}{' '}
                {formatCurrency(report.summary.subtotalAmount, currency, language)}
              </p>
            </div>

            <div className="bg-white dark:bg-[#0A5C44] rounded-2xl border border-[#CDEBDD] dark:border-[#1F5C46] p-5 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                <span>{tr('عدد فواتير المشتريات', 'Purchase Invoices Count', 'خریداری انوائسز کی تعداد')}</span>
                <span className="w-8 h-8 rounded-xl bg-[#0E7C5B]/10 text-[#0E7C5B] dark:text-[#6FD3AE] flex items-center justify-center">
                  <Receipt className="w-4 h-4" />
                </span>
              </div>
              <div className="text-xl sm:text-2xl font-extrabold text-[#064E3B] dark:text-white font-mono-num">
                {report.summary.invoiceCount}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num">
                {tr('متوسط الفاتورة:', 'Avg. Invoice:', 'اوسط انوائس:')}{' '}
                {formatCurrency(report.summary.averageInvoiceAmount, currency, language)}
              </p>
            </div>

            <div className="bg-white dark:bg-[#0A5C44] rounded-2xl border border-[#CDEBDD] dark:border-[#1F5C46] p-5 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                <span>{tr('إجمالي الضرائب', 'Total VAT', 'کل ٹیکس')}</span>
                <span className="w-8 h-8 rounded-xl bg-[#0E7C5B]/10 text-[#0E7C5B] dark:text-[#6FD3AE] flex items-center justify-center">
                  <Percent className="w-4 h-4" />
                </span>
              </div>
              <div className="text-xl sm:text-2xl font-extrabold text-[#0E7C5B] dark:text-[#6FD3AE] font-mono-num">
                {formatCurrency(report.summary.totalVat, currency, language)}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {tr('إجمالي ضريبة القيمة المضافة', 'Total Value Added Tax', 'کل ویلیو ایڈڈ ٹیکس')}
              </p>
            </div>

            <div className="bg-white dark:bg-[#0A5C44] rounded-2xl border border-[#CDEBDD] dark:border-[#1F5C46] p-5 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                <span>{tr('إجمالي الخصومات', 'Total Discounts', 'کل رعایتیں')}</span>
                <span className="w-8 h-8 rounded-xl bg-[#08C99B]/15 text-[#0A6649] dark:text-[#08C99B] flex items-center justify-center">
                  <Tag className="w-4 h-4" />
                </span>
              </div>
              <div className="text-xl sm:text-2xl font-extrabold text-[#0A6649] dark:text-[#08C99B] font-mono-num">
                {formatCurrency(report.summary.totalDiscount, currency, language)}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {tr(
                  'إجمالي الخصومات المسجلة على الفواتير',
                  'Total discounts recorded across invoices',
                  'انوائسز پر درج کل رعایتیں'
                )}
              </p>
            </div>
          </section>

          {/* Breakdown Tables: By Branch & By Supplier */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
            {/* By Branch */}
            <div className="bg-white dark:bg-[#0A5C44] rounded-2xl border border-[#CDEBDD] dark:border-[#1F5C46] overflow-hidden flex flex-col">
              <div className="px-5 py-4 border-b border-[#DDF3E8] dark:border-[#1F5C46] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <GitBranch className="w-4 h-4 text-[#0E7C5B] dark:text-[#6FD3AE]" />
                  <h3 className="text-sm sm:text-base font-bold text-[#064E3B] dark:text-white">
                    {tr('إجمالي المشتريات حسب الفرع', 'Purchases by Branch', 'برانچ کے لحاظ سے خریداری')}
                  </h3>
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {report.byBranch.length} {tr('فرع', 'branch(es)', 'برانچ')}
                </span>
              </div>

              {report.byBranch.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  {tr(
                    'لا توجد مشتريات ضمن النطاق المحدد لعرض توزيع الفروع.',
                    'No purchases within the selected range to show branch breakdown.',
                    'منتخب مدت میں برانچ کی تقسیم دکھانے کے لیے کوئی خریداری موجود نہیں۔'
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto flex-1">
                  <table className="w-full text-start border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#ECFDF5] dark:bg-[#053F30] border-b border-[#CDEBDD] dark:border-[#1F5C46] text-slate-600 dark:text-slate-400 font-bold">
                        <th className="py-2.5 px-4 text-start">{tr('الفرع', 'Branch', 'برانچ')}</th>
                        <th className="py-2.5 px-3 text-center">{tr('الفواتير', 'Invoices', 'انوائسز')}</th>
                        <th className="py-2.5 px-3 text-center">{tr('الضريبة', 'VAT', 'ٹیکس')}</th>
                        <th className="py-2.5 px-4 text-end">{tr('الإجمالي', 'Total', 'کل')}</th>
                        <th className="py-2.5 px-3 text-center">{tr('النسبة', 'Share', 'حصہ')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DDF3E8] dark:divide-[#1F5C46]/70">
                      {report.byBranch.map((br) => (
                        <tr
                          key={br.id}
                          onClick={() =>
                            setFilters((prev) => ({
                              ...prev,
                              branchId: prev.branchId === br.id ? 'all' : br.id,
                            }))
                          }
                          title={tr(
                            'اضغط للتصفية حسب هذا الفرع',
                            'Click to filter by this branch',
                            'اس برانچ کے لحاظ سے فلٹر کرنے کے لیے کلک کریں'
                          )}
                          className={`cursor-pointer hover:bg-[#ECFDF5] dark:hover:bg-[#0C6B4F]/60 transition-colors ${
                            filters.branchId === br.id ? 'bg-[#0E7C5B]/8 dark:bg-[#0E7C5B]/15' : ''
                          }`}
                        >
                          <td className="py-3 px-4 font-bold text-[#064E3B] dark:text-white">
                            <div>{br.name}</div>
                            <div className="w-full h-1.5 bg-[#DDF3E8] dark:bg-[#053F30] rounded-full mt-1.5 overflow-hidden">
                              <div
                                className="h-full bg-[#0E7C5B] rounded-full"
                                style={{ width: `${Math.min(100, br.sharePercent)}%` }}
                              />
                            </div>
                          </td>
                          <td className="py-3 px-3 text-center font-mono-num text-slate-700 dark:text-slate-300">
                            {br.invoiceCount}
                          </td>
                          <td className="py-3 px-3 text-center font-mono-num text-slate-600 dark:text-slate-400">
                            {formatCurrency(br.vatAmount, currency, language)}
                          </td>
                          <td className="py-3 px-4 text-end font-mono-num font-bold text-[#064E3B] dark:text-white whitespace-nowrap">
                            {formatCurrency(br.totalAmount, currency, language)}
                          </td>
                          <td className="py-3 px-3 text-center font-mono-num text-slate-500 dark:text-slate-400">
                            {br.sharePercent.toFixed(1)}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* By Supplier */}
            <div className="bg-white dark:bg-[#0A5C44] rounded-2xl border border-[#CDEBDD] dark:border-[#1F5C46] overflow-hidden flex flex-col">
              <div className="px-5 py-4 border-b border-[#DDF3E8] dark:border-[#1F5C46] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Truck className="w-4 h-4 text-[#0A6649] dark:text-[#08C99B]" />
                  <h3 className="text-sm sm:text-base font-bold text-[#064E3B] dark:text-white">
                    {tr('إجمالي المشتريات حسب المورد', 'Purchases by Supplier', 'سپلائر کے لحاظ سے خریداری')}
                  </h3>
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {report.bySupplier.length} {tr('مورد', 'supplier(s)', 'سپلائر')}
                </span>
              </div>

              {report.bySupplier.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  {tr(
                    'لا توجد مشتريات ضمن النطاق المحدد لعرض توزيع الموردين.',
                    'No purchases within the selected range to show supplier breakdown.',
                    'منتخب مدت میں سپلائر کی تقسیم دکھانے کے لیے کوئی خریداری موجود نہیں۔'
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto flex-1">
                  <table className="w-full text-start border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#ECFDF5] dark:bg-[#053F30] border-b border-[#CDEBDD] dark:border-[#1F5C46] text-slate-600 dark:text-slate-400 font-bold">
                        <th className="py-2.5 px-4 text-start">{tr('المورد', 'Supplier', 'سپلائر')}</th>
                        <th className="py-2.5 px-3 text-center">{tr('الفواتير', 'Invoices', 'انوائسز')}</th>
                        <th className="py-2.5 px-3 text-center">{tr('الضريبة', 'VAT', 'ٹیکس')}</th>
                        <th className="py-2.5 px-4 text-end">{tr('الإجمالي', 'Total', 'کل')}</th>
                        <th className="py-2.5 px-3 text-center">{tr('النسبة', 'Share', 'حصہ')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DDF3E8] dark:divide-[#1F5C46]/70">
                      {report.bySupplier.map((sup) => (
                        <tr
                          key={sup.id}
                          onClick={() =>
                            setFilters((prev) => ({
                              ...prev,
                              supplierId: prev.supplierId === sup.id ? 'all' : sup.id,
                            }))
                          }
                          title={tr(
                            'اضغط للتصفية حسب هذا المورد',
                            'Click to filter by this supplier',
                            'اس سپلائر کے لحاظ سے فلٹر کرنے کے لیے کلک کریں'
                          )}
                          className={`cursor-pointer hover:bg-[#ECFDF5] dark:hover:bg-[#0C6B4F]/60 transition-colors ${
                            filters.supplierId === sup.id ? 'bg-[#08C99B]/10' : ''
                          }`}
                        >
                          <td className="py-3 px-4 font-bold text-[#064E3B] dark:text-white">
                            <div>{sup.name}</div>
                            {sup.secondaryLabel && (
                              <div className="text-[10px] font-mono text-slate-400 mt-0.5" dir="ltr">
                                {sup.secondaryLabel}
                              </div>
                            )}
                            <div className="w-full h-1.5 bg-[#DDF3E8] dark:bg-[#053F30] rounded-full mt-1.5 overflow-hidden">
                              <div
                                className="h-full bg-[#08C99B] rounded-full"
                                style={{ width: `${Math.min(100, sup.sharePercent)}%` }}
                              />
                            </div>
                          </td>
                          <td className="py-3 px-3 text-center font-mono-num text-slate-700 dark:text-slate-300">
                            {sup.invoiceCount}
                          </td>
                          <td className="py-3 px-3 text-center font-mono-num text-slate-600 dark:text-slate-400">
                            {formatCurrency(sup.vatAmount, currency, language)}
                          </td>
                          <td className="py-3 px-4 text-end font-mono-num font-bold text-[#064E3B] dark:text-white whitespace-nowrap">
                            {formatCurrency(sup.totalAmount, currency, language)}
                          </td>
                          <td className="py-3 px-3 text-center font-mono-num text-slate-500 dark:text-slate-400">
                            {sup.sharePercent.toFixed(1)}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>

          {/* Detailed Purchase Invoices Table + Expandable Line Items */}
          <section className="bg-white dark:bg-[#0A5C44] rounded-2xl border border-[#CDEBDD] dark:border-[#1F5C46] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#DDF3E8] dark:border-[#1F5C46] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-[#0E7C5B] dark:text-[#6FD3AE]" />
                <h3 className="text-sm sm:text-base font-bold text-[#064E3B] dark:text-white">
                  {tr('تفاصيل فواتير المشتريات', 'Purchase Invoices Details', 'خریداری انوائسز کی تفصیلات')}
                </h3>
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {tr(
                  'اضغط على أي فاتورة لعرض الأصناف والكميات والأسعار والضرائب والخصومات',
                  'Click any invoice to view line items, quantities, prices, VAT, and discounts',
                  'اشیاء، مقدار، قیمتیں، ٹیکس اور رعایت دیکھنے کے لیے کسی بھی انوائس پر کلک کریں'
                )}
              </span>
            </div>

            {report.invoices.length === 0 ? (
              <div className="p-10 text-center space-y-2.5">
                <div className="w-12 h-12 rounded-2xl bg-[#ECFDF5] dark:bg-[#053F30] text-slate-400 flex items-center justify-center mx-auto">
                  <Receipt className="w-6 h-6" />
                </div>
                <h4 className="text-sm font-bold text-[#064E3B] dark:text-white">
                  {purchases.length === 0
                    ? tr(
                        'لا توجد فواتير مشتريات مسجلة في المؤسسة حتى الآن',
                        'No purchase invoices recorded in this organization yet',
                        'اس ادارے میں ابھی تک کوئی خریداری انوائس درج نہیں ہوئی'
                      )
                    : tr(
                        'لا توجد فواتير مطابقة لمعايير التصفية الحالية',
                        'No invoices match the current filter criteria',
                        'موجودہ فلٹرز کے مطابق کوئی انوائس نہیں ملی'
                      )}
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  {purchases.length === 0
                    ? tr(
                        'ستظهر هنا تقارير المشتريات التفصيلية تلقائياً فور تسجيل أول فاتورة مشتريات من قِبل المسؤول أو مسؤولي الفروع.',
                        'Detailed purchase reports will automatically appear here as soon as the first purchase invoice is logged by a supervisor or branch manager.',
                        'جیسے ہی سپروائزر یا برانچ مینیجر پہلی خریداری انوائس درج کریں گے، تفصیلی رپورٹس خودکار طور پر یہاں ظاہر ہو جائیں گی۔'
                      )
                    : tr(
                        'جرّب توسيع الفترة الزمنية أو اختيار «جميع الفروع» و«جميع الموردين».',
                        'Try widening the date range or selecting "All Branches" and "All Suppliers".',
                        'تاریخ کی حد وسیع کرنے یا "تمام برانچز" اور "تمام سپلائرز" منتخب کرنے کی کوشش کریں۔'
                      )}
                </p>
                {hasActiveFilters && (
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="px-4 py-2 rounded-xl text-xs font-bold bg-[#0E7C5B] text-white hover:bg-[#0A6649] transition-colors"
                    >
                      {tr('عرض جميع المشتريات', 'Show All Purchases', 'تمام خریداری دکھائیں')}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <>
                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-start border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#ECFDF5] dark:bg-[#053F30] border-b border-[#CDEBDD] dark:border-[#1F5C46] text-slate-600 dark:text-slate-400 font-bold">
                        <th className="py-3 px-4 text-start">{tr('التاريخ', 'Date', 'تاریخ')}</th>
                        <th className="py-3 px-3 text-start">{tr('رقم الفاتورة', 'Invoice #', 'انوائس نمبر')}</th>
                        <th className="py-3 px-3 text-start">{tr('الفرع', 'Branch', 'برانچ')}</th>
                        <th className="py-3 px-3 text-start">{tr('المورد', 'Supplier', 'سپلائر')}</th>
                        <th className="py-3 px-3 text-center">{tr('الدفع', 'Payment', 'ادائیگی')}</th>
                        <th className="py-3 px-3 text-end">{tr('قبل الضريبة', 'Subtotal', 'ٹیکس سے پہلے')}</th>
                        <th className="py-3 px-3 text-end">{tr('الخصم', 'Discount', 'رعایت')}</th>
                        <th className="py-3 px-3 text-end">{tr('الضريبة', 'VAT', 'ٹیکس')}</th>
                        <th className="py-3 px-4 text-end">{tr('الإجمالي', 'Total', 'کل')}</th>
                        <th className="py-3 px-3 text-center w-24">{tr('الأصناف', 'Items', 'اشیاء')}</th>
                        <th className="py-3 px-3 text-center">{tr('أرشفة Drive', 'Drive Archive', 'Drive آرکائیو')}</th>
                        <th className="py-3 px-3 text-center">{tr('إجراءات', 'Actions', 'اقدامات')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DDF3E8] dark:divide-[#1F5C46]/70">
                      {report.invoices.map((inv) => {
                        const isExpanded = expandedInvoiceId === inv.id;
                        const isLoadingItems = loadingItemsId === inv.id;
                        return (
                          <React.Fragment key={inv.id}>
                            <tr
                              onClick={() => void handleToggleInvoiceDetails(inv)}
                              className={`cursor-pointer hover:bg-[#ECFDF5] dark:hover:bg-[#0C6B4F]/50 transition-colors ${
                                isExpanded ? 'bg-[#0E7C5B]/6 dark:bg-[#0E7C5B]/12' : ''
                              }`}
                            >
                              <td className="py-3.5 px-4 font-mono-num text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                {inv.date}
                              </td>
                              <td className="py-3.5 px-3 font-mono-num font-bold text-[#064E3B] dark:text-white whitespace-nowrap">
                                {inv.invoiceNumber}
                              </td>
                              <td className="py-3.5 px-3 text-slate-700 dark:text-slate-300 font-medium">
                                {inv.branchName}
                              </td>
                              <td className="py-3.5 px-3">
                                <div className="font-bold text-[#064E3B] dark:text-white">
                                  {inv.supplierName}
                                </div>
                                {inv.supplierTaxNumber && (
                                  <div className="text-[10px] font-mono text-slate-400" dir="ltr">
                                    {inv.supplierTaxNumber}
                                  </div>
                                )}
                              </td>
                              <td className="py-3.5 px-3 text-center text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                {formatPaymentMethod(inv)}
                              </td>
                              <td className="py-3.5 px-3 text-end font-mono-num text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                {formatCurrency(inv.subtotalAmount, currency, language)}
                              </td>
                              <td className="py-3.5 px-3 text-end font-mono-num text-[#0A6649] dark:text-[#08C99B] whitespace-nowrap">
                                {inv.discountAmount > 0
                                  ? `-${formatCurrency(inv.discountAmount, currency, language)}`
                                  : '0.00'}
                              </td>
                              <td className="py-3.5 px-3 text-end font-mono-num text-[#0E7C5B] dark:text-[#6FD3AE] whitespace-nowrap">
                                {formatCurrency(inv.vatAmount, currency, language)}
                                <span className="text-[10px] text-slate-400 ms-1">
                                  ({inv.vatRate}%)
                                </span>
                              </td>
                              <td className="py-3.5 px-4 text-end font-mono-num font-extrabold text-[#064E3B] dark:text-white whitespace-nowrap">
                                {formatCurrency(inv.totalAmount, currency, language)}
                              </td>
                              <td className="py-3.5 px-3 text-center">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleToggleInvoiceDetails(inv);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-[#0E7C5B] dark:text-[#6FD3AE] bg-[#0E7C5B]/10 hover:bg-[#0E7C5B]/20 transition-colors whitespace-nowrap"
                                >
                                  <span>
                                    {isExpanded
                                      ? tr('إخفاء', 'Hide', 'چھپائیں')
                                      : tr('التفاصيل', 'Details', 'تفصیل')}
                                  </span>
                                  {isExpanded ? (
                                    <ChevronUp className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </td>
                              <td className="py-3.5 px-3 text-center">
                                <div
                                  className="flex items-center justify-center gap-1.5"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <span
                                    className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap ${getPurchaseArchiveBadge(inv.purchase).class}`}
                                    title={
                                      purchaseArchiveMap.get(inv.id)?.archiveError ||
                                      purchaseArchiveMap.get(inv.id)?.driveExcelFileName ||
                                      ''
                                    }
                                  >
                                    {getPurchaseArchiveBadge(inv.purchase).label}
                                  </span>
                                  {needsPurchaseArchive(inv.purchase) ? (
                                    <button
                                      type="button"
                                      onClick={() => void handleArchiveSinglePurchase(inv.id)}
                                      disabled={archiveBusyId === inv.id}
                                      title={tr('أرشفة ملف Excel في Google Drive', 'Archive Excel file to Google Drive', 'Google Drive میں Excel فائل آرکائیو کریں')}
                                      className="p-1 rounded-lg bg-[#0E7C5B]/10 hover:bg-[#0E7C5B]/20 text-[#0E7C5B] dark:text-[#6FD3AE] border border-[#0E7C5B]/30 disabled:opacity-50"
                                    >
                                      <CloudUpload
                                        className={`w-3.5 h-3.5 ${archiveBusyId === inv.id ? 'animate-pulse' : ''}`}
                                      />
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => void handleDownloadArchivedPurchase(inv.id)}
                                      disabled={archiveBusyId === inv.id}
                                      title={tr('تنزيل ملف الأرشيف من Google Drive', 'Download archived file from Google Drive', 'Google Drive سے آرکائیو فائل ڈاؤن لوڈ کریں')}
                                      className="p-1 rounded-lg bg-[#08C99B]/10 hover:bg-[#08C99B]/20 text-[#0A6649] dark:text-[#08C99B] border border-[#08C99B]/30 disabled:opacity-50"
                                    >
                                      <Download
                                        className={`w-3.5 h-3.5 ${archiveBusyId === inv.id ? 'animate-pulse' : ''}`}
                                      />
                                    </button>
                                  )}
                                  {!needsPurchaseArchive(inv.purchase) && !purgedIds[inv.id] && !(Array.isArray(inv.purchase.items) && inv.purchase.items.length === 0) && detailsPresence[inv.id] !== false && (
                                    <button
                                      type="button"
                                      onClick={() => { setPurgingPurchase(inv.purchase); setPurgeError(null); }}
                                      title={tr('حذف أصناف الفاتورة من قاعدة البيانات بعد التحقق من ملف Drive', 'Delete invoice items from the database after verifying the Drive file', 'Drive فائل کی تصدیق کے بعد اشیاء حذف کریں')}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-200 border border-amber-500/50"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                      <span>{tr('حذف التفاصيل من القاعدة', 'Purge Details', 'تفصیل حذف کریں')}</span>
                                    </button>
                                  )}
                                </div>
                                {getArchiveFailureText(inv.purchase) && (
                                  <div className="mt-1.5 max-w-[260px] text-start p-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-[10px] leading-relaxed whitespace-normal">
                                    {getArchiveFailureText(inv.purchase)}
                                  </div>
                                )}
                              </td>
                              <td className="py-3.5 px-3 text-center">
                                <div
                                  className="flex items-center justify-center gap-1.5"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <button
                                    type="button"
                                    onClick={() => openEditPurchase(inv.purchase)}
                                    title={tr('تعديل رقم الفاتورة والتاريخ والإجمالي', 'Edit invoice number, date and total', 'انوائس نمبر، تاریخ اور کل تبدیل کریں')}
                                    className="p-1.5 rounded-lg bg-[#0E7C5B]/10 hover:bg-[#0E7C5B]/20 text-[#0E7C5B] dark:text-[#6FD3AE] border border-[#0E7C5B]/30"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => { setDeletingPurchase(inv.purchase); setDeleteError(null); }}
                                    title={tr('حذف الفاتورة', 'Delete invoice', 'انوائس حذف کریں')}
                                    className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/30"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>

                            {isExpanded && (
                              <tr className="bg-[#ECFDF5]/80 dark:bg-[#053F30]/85">
                                <td colSpan={12} className="p-4 sm:p-5">
                                  <InvoiceDetailsPanel
                                    inv={inv}
                                    currency={currency}
                                    language={language}
                                    loadingItems={isLoadingItems}
                                    tr={tr}
                                    archive={purchaseArchiveMap.get(inv.id)}
                                    syncedFromDrive={Boolean(driveSyncedIds[inv.id])}
                                  />
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="bg-[#0E7C5B]/8 dark:bg-[#0E7C5B]/15 border-t-2 border-[#0E7C5B]/30 font-extrabold text-[#064E3B] dark:text-white">
                        <td colSpan={5} className="py-3.5 px-4 text-start">
                          {tr('المجموع الكلي', 'Grand Total', 'مجموعی کل')} ({report.summary.invoiceCount}{' '}
                          {tr('فاتورة', 'invoices', 'انوائسز')})
                        </td>
                        <td className="py-3.5 px-3 text-end font-mono-num whitespace-nowrap">
                          {formatCurrency(report.summary.subtotalAmount, currency, language)}
                        </td>
                        <td className="py-3.5 px-3 text-end font-mono-num text-[#0A6649] dark:text-[#08C99B] whitespace-nowrap">
                          {formatCurrency(report.summary.totalDiscount, currency, language)}
                        </td>
                        <td className="py-3.5 px-3 text-end font-mono-num text-[#0E7C5B] dark:text-[#6FD3AE] whitespace-nowrap">
                          {formatCurrency(report.summary.totalVat, currency, language)}
                        </td>
                        <td className="py-3.5 px-4 text-end font-mono-num whitespace-nowrap">
                          {formatCurrency(report.summary.totalAmount, currency, language)}
                        </td>
                        <td className="py-3.5 px-3 text-center text-[11px] font-mono">
                          {currency}
                        </td>
                        <td className="py-3.5 px-3" />
                        <td className="py-3.5 px-3" />
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {/* Mobile Stacked Cards */}
                <div className="md:hidden divide-y divide-[#CDEBDD] dark:divide-[#1F5C46]">
                  {report.invoices.map((inv) => {
                    const isExpanded = expandedInvoiceId === inv.id;
                    const isLoadingItems = loadingItemsId === inv.id;
                    return (
                      <div key={inv.id} className="p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-[#064E3B] dark:text-white truncate">
                              {inv.supplierName}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              <span className="font-mono-num">{inv.invoiceNumber}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-num">{inv.date}</span>
                              <span aria-hidden="true">·</span>
                              <span>{inv.branchName}</span>
                            </div>
                          </div>
                          <div className="text-end shrink-0">
                            <div className="text-sm font-extrabold font-mono-num text-[#064E3B] dark:text-white">
                              {formatCurrency(inv.totalAmount, currency, language)}
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400">
                              {formatPaymentMethod(inv)}
                            </div>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-2 text-[11px] pt-2 border-t border-[#DDF3E8] dark:border-[#1F5C46]/70">
                          <div>
                            <span className="text-slate-400 block">
                              {tr('قبل الضريبة', 'Subtotal', 'ٹیکس سے پہلے')}
                            </span>
                            <span className="font-mono-num font-bold text-slate-700 dark:text-slate-200">
                              {formatCurrency(inv.subtotalAmount, currency, language)}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-400 block">
                              {tr('الخصم', 'Discount', 'رعایت')}
                            </span>
                            <span className="font-mono-num font-bold text-[#0A6649] dark:text-[#08C99B]">
                              {formatCurrency(inv.discountAmount, currency, language)}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-400 block">
                              {tr('الضريبة', 'VAT', 'ٹیکس')} ({inv.vatRate}%)
                            </span>
                            <span className="font-mono-num font-bold text-[#0E7C5B] dark:text-[#6FD3AE]">
                              {formatCurrency(inv.vatAmount, currency, language)}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${getPurchaseArchiveBadge(inv.purchase).class}`}
                          >
                            {getPurchaseArchiveBadge(inv.purchase).label}
                          </span>
                          {needsPurchaseArchive(inv.purchase) ? (
                            <button
                              type="button"
                              onClick={() => void handleArchiveSinglePurchase(inv.id)}
                              disabled={archiveBusyId === inv.id}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-[#0E7C5B] hover:bg-[#0A6649] text-white disabled:opacity-50"
                            >
                              <CloudUpload className={`w-3.5 h-3.5 ${archiveBusyId === inv.id ? 'animate-pulse' : ''}`} />
                              <span>{purchaseArchiveMap.get(inv.id)?.archiveStatus === 'failed' ? tr('إعادة الأرشفة في Google Drive', 'Retry Archiving to Google Drive', 'Google Drive میں دوبارہ آرکائیو کریں') : tr('أرشفة في Google Drive', 'Archive to Google Drive', 'Google Drive میں آرکائیو کریں')}</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleDownloadArchivedPurchase(inv.id)}
                              disabled={archiveBusyId === inv.id}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-[#08C99B]/15 hover:bg-[#08C99B]/25 text-[#0A6649] dark:text-[#08C99B] disabled:opacity-50"
                            >
                              <Download className={`w-3.5 h-3.5 ${archiveBusyId === inv.id ? 'animate-pulse' : ''}`} />
                              <span>{tr('تنزيل ملف الأرشيف', 'Download Archived File', 'آرکائیو فائل ڈاؤن لوڈ کریں')}</span>
                            </button>
                          )}
                          {!needsPurchaseArchive(inv.purchase) && !purgedIds[inv.id] && !(Array.isArray(inv.purchase.items) && inv.purchase.items.length === 0) && detailsPresence[inv.id] !== false && (
                            <button
                              type="button"
                              onClick={() => { setPurgingPurchase(inv.purchase); setPurgeError(null); }}
                              className="basis-full min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-extrabold bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-200 border border-amber-500/50"
                            >
                              <Trash2 className="w-4 h-4" />
                              <span>{tr('حذف التفاصيل من القاعدة', 'Purge Details', 'تفصیل حذف کریں')}</span>
                            </button>
                          )}
                        </div>

                        {getArchiveFailureText(inv.purchase) && (
                          <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-[11px] leading-relaxed">
                            {getArchiveFailureText(inv.purchase)}
                          </div>
                        )}

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openEditPurchase(inv.purchase)}
                            className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-[#0E7C5B] dark:text-[#6FD3AE] bg-[#0E7C5B]/10 hover:bg-[#0E7C5B]/20 transition-colors"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>{tr('تعديل الفاتورة', 'Edit Invoice', 'انوائس تبدیل کریں')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => { setDeletingPurchase(inv.purchase); setDeleteError(null); }}
                            className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-rose-600 dark:text-rose-400 bg-rose-500/10 hover:bg-rose-500/20 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>{tr('حذف الفاتورة', 'Delete Invoice', 'انوائس حذف کریں')}</span>
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => void handleToggleInvoiceDetails(inv)}
                          className="w-full min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-[#0E7C5B] dark:text-[#6FD3AE] bg-[#0E7C5B]/10 hover:bg-[#0E7C5B]/20 transition-colors"
                        >
                          <span>
                            {isExpanded
                              ? tr('إخفاء تفاصيل الأصناف', 'Hide Line Items', 'اشیاء کی تفصیل چھپائیں')
                              : tr('عرض الأصناف وتفاصيل الفاتورة', 'View Items & Invoice Details', 'اشیاء اور انوائس کی تفصیل دیکھیں')}
                          </span>
                          {isExpanded ? (
                            <ChevronUp className="w-4 h-4" />
                          ) : (
                            <ChevronDown className="w-4 h-4" />
                          )}
                        </button>

                        {isExpanded && (
                          <div className="pt-2">
                            <InvoiceDetailsPanel
                              inv={inv}
                              currency={currency}
                              language={language}
                              loadingItems={isLoadingItems}
                              tr={tr}
                              archive={purchaseArchiveMap.get(inv.id)}
                              syncedFromDrive={Boolean(driveSyncedIds[inv.id])}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </section>
        </>
      )}

      {editingPurchase && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-3" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0A5C44] border border-[#CDEBDD] dark:border-[#1F5C46] p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-[#064E3B] dark:text-white">
                {tr('تعديل فاتورة المشتريات', 'Edit Purchase Invoice', 'خریداری انوائس تبدیل کریں')}
              </h3>
              <button
                type="button"
                onClick={() => setEditingPurchase(null)}
                disabled={editBusy}
                className="p-1.5 rounded-lg hover:bg-[#ECFDF5] dark:hover:bg-[#0C6B4F] text-slate-500 disabled:opacity-50"
                aria-label={tr('إغلاق', 'Close', 'بند کریں')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {editingPurchase.supplierName || ''} · {editingPurchase.branchName || ''}
            </p>
            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  {tr('رقم الفاتورة', 'Invoice Number', 'انوائس نمبر')}
                </span>
                <input
                  type="text"
                  value={editForm.invoiceNumber}
                  maxLength={80}
                  onChange={(e) => setEditForm((f) => ({ ...f, invoiceNumber: e.target.value }))}
                  className="w-full rounded-xl border border-[#CDEBDD] dark:border-[#1F5C46] bg-white dark:bg-[#053F30] px-3 py-2.5 text-sm text-[#064E3B] dark:text-white outline-none focus:border-[#0E7C5B]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  {tr('تاريخ الفاتورة', 'Invoice Date', 'انوائس کی تاریخ')}
                </span>
                <input
                  type="date"
                  value={editForm.date}
                  onChange={(e) => setEditForm((f) => ({ ...f, date: e.target.value }))}
                  className="w-full rounded-xl border border-[#CDEBDD] dark:border-[#1F5C46] bg-white dark:bg-[#053F30] px-3 py-2.5 text-sm text-[#064E3B] dark:text-white outline-none focus:border-[#0E7C5B]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  {tr('إجمالي الفاتورة (السعر)', 'Invoice Total (Price)', 'انوائس کی کل رقم')} ({currency})
                </span>
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={editForm.totalAmount}
                  onChange={(e) => setEditForm((f) => ({ ...f, totalAmount: e.target.value }))}
                  className="w-full rounded-xl border border-[#CDEBDD] dark:border-[#1F5C46] bg-white dark:bg-[#053F30] px-3 py-2.5 text-sm font-mono-num text-[#064E3B] dark:text-white outline-none focus:border-[#0E7C5B]"
                />
              </label>
            </div>
            {editError && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{editError}</span>
              </div>
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleSubmitEditPurchase()}
                disabled={editBusy}
                className="flex-1 min-h-[44px] rounded-xl bg-[#0E7C5B] hover:bg-[#0A6649] text-white text-sm font-bold disabled:opacity-50"
              >
                {editBusy
                  ? tr('جاري الحفظ...', 'Saving...', 'محفوظ ہو رہا ہے...')
                  : tr('حفظ التعديل', 'Save Changes', 'تبدیلی محفوظ کریں')}
              </button>
              <button
                type="button"
                onClick={() => setEditingPurchase(null)}
                disabled={editBusy}
                className="flex-1 min-h-[44px] rounded-xl border border-[#CDEBDD] dark:border-[#1F5C46] text-sm font-bold text-slate-700 dark:text-slate-200 disabled:opacity-50"
              >
                {tr('إلغاء', 'Cancel', 'منسوخ کریں')}
              </button>
            </div>
          </div>
        </div>
      )}


      {purgingPurchase && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-3" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0A5C44] border border-[#CDEBDD] dark:border-[#1F5C46] p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-amber-700 dark:text-amber-300">
                {tr('حذف تفاصيل الفاتورة من قاعدة البيانات', 'Purge Invoice Details from Database', 'انوائس کی تفصیل ڈیٹا بیس سے حذف کریں')}
              </h3>
              <button type="button" onClick={() => setPurgingPurchase(null)} disabled={purgeBusy} className="p-1.5 rounded-lg hover:bg-[#ECFDF5] dark:hover:bg-[#0C6B4F] text-slate-500 disabled:opacity-50" aria-label={tr('إغلاق', 'Close', 'بند کریں')}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
              {tr(
                `سيتحقق البرنامج أولًا من ملف فاتورة ${purgingPurchase.invoiceNumber || ''} في Google Drive وبصمته ومطابقة أصنافه، ثم يحذف الأصناف فقط من قاعدة البيانات لتوفير المساحة. ملخص الفاتورة والمجاميع تبقى، والأصناف تظهر بالمزامنة من Drive عند فتح التفاصيل. إن فشل التحقق لن يُحذف شيء.`,
                `The app first verifies invoice ${purgingPurchase.invoiceNumber || ''} in Google Drive, its hash and its items, then deletes only the items from the database. The summary and totals remain, and items sync back from Drive. If verification fails, nothing is deleted.`,
                'پہلے Drive فائل کی تصدیق ہوگی، پھر صرف اشیاء حذف ہوں گی۔ خلاصہ اور مجموعے باقی رہیں گے۔'
              )}
            </p>
            {purgeError && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{purgeError}</span>
              </div>
            )}
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => void handleConfirmPurgePurchase()} disabled={purgeBusy} className="flex-1 min-h-[44px] rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold disabled:opacity-50">
                {purgeBusy ? tr('جاري التحقق والحذف...', 'Verifying and purging...', 'تصدیق اور حذف جاری ہے...') : tr('نعم، تحقق واحذف التفاصيل', 'Yes, Verify and Purge', 'ہاں، تصدیق کر کے حذف کریں')}
              </button>
              <button type="button" onClick={() => setPurgingPurchase(null)} disabled={purgeBusy} className="flex-1 min-h-[44px] rounded-xl border border-[#CDEBDD] dark:border-[#1F5C46] text-sm font-bold text-slate-700 dark:text-slate-200 disabled:opacity-50">
                {tr('إلغاء', 'Cancel', 'منسوخ کریں')}
              </button>
            </div>
          </div>
        </div>
      )}
      {bulkPurgeOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-3" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0A5C44] border border-[#CDEBDD] dark:border-[#1F5C46] p-5 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-amber-700 dark:text-amber-300">
                {tr('حذف تفاصيل الكل من قاعدة البيانات', 'Purge All Details from Database', 'سب کی تفصیل ڈیٹا بیس سے حذف کریں')}
              </h3>
              <button type="button" onClick={() => setBulkPurgeOpen(false)} disabled={bulkPurgeBusy} className="p-1.5 rounded-lg hover:bg-[#ECFDF5] dark:hover:bg-[#0C6B4F] text-slate-500 disabled:opacity-50" aria-label={tr('إغلاق', 'Close', 'بند کریں')}>
                <X className="w-4 h-4" />
              </button>
            </div>
            {!bulkPurgeResult && (
              <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                {tr(
                  `سيمر البرنامج على (${purgeablePurchases.length}) فاتورة مشتريات مؤرشفة واحدة واحدة: يتحقق من ملف كل فاتورة في Google Drive وبصمته ومطابقة أصنافه، ثم يحذف الأصناف فقط من قاعدة البيانات لتوفير المساحة. ملخصات الفواتير والمجاميع والتقارير تبقى كما هي، والأصناف تظهر بالمزامنة من Drive عند فتح التفاصيل أو التصدير. أي فاتورة يفشل تحققها تُتخطى دون حذف ويظهر سببها في التقرير. قد يأخذ وقتًا بحسب العدد، فابقَ في هذه الشاشة حتى ينتهي.`,
                  `The app will go through (${purgeablePurchases.length}) archived purchase invoice(s) one by one: verify each Drive file, its hash and its items, then delete only the items from the database. Summaries, totals and reports stay as they are, and items sync back from Drive. Any invoice that fails verification is skipped with its reason reported. This may take a while; stay on this screen until it finishes.`,
                  'ہر آرکائیو شدہ انوائس کی Drive فائل کی تصدیق کے بعد صرف اشیاء حذف ہوں گی؛ خلاصے، مجموعے اور رپورٹس باقی رہیں گے۔'
                )}
              </p>
            )}
            {bulkPurgeBusy && bulkPurgeProgress && (
              <div className="space-y-2">
                <div className="h-2.5 rounded-full bg-amber-500/15 overflow-hidden">
                  <div
                    className="h-full bg-amber-600 transition-all"
                    style={{ width: `${bulkPurgeProgress.total ? Math.round((bulkPurgeProgress.done / bulkPurgeProgress.total) * 100) : 0}%` }}
                  />
                </div>
                <p className="text-xs font-bold text-amber-800 dark:text-amber-200">
                  {tr(
                    `جاري التحقق والحذف: ${bulkPurgeProgress.done} من ${bulkPurgeProgress.total} · نجحت (${bulkPurgeProgress.succeeded}) · تُخطيت (${bulkPurgeProgress.skipped})`,
                    `Verifying and purging: ${bulkPurgeProgress.done} of ${bulkPurgeProgress.total} · succeeded (${bulkPurgeProgress.succeeded}) · skipped (${bulkPurgeProgress.skipped})`,
                    `تصدیق اور حذف: ${bulkPurgeProgress.done} / ${bulkPurgeProgress.total}`
                  )}
                </p>
              </div>
            )}
            {bulkPurgeResult && (
              <div className="space-y-2 text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                <p className="font-bold">
                  {tr(
                    `انتهى حذف تفاصيل الكل: نجحت (${bulkPurgeResult.succeeded.length}) فاتورة وحُذف (${bulkPurgeResult.succeeded.reduce((sum, entry) => sum + entry.deletedItems, 0)}) صنف، منها (${bulkPurgeResult.succeeded.filter((e) => e.repaired).length}) أُعيدت أرشفتها لإصلاح نسخة Drive قبل الحذف، وتُخطيت (${bulkPurgeResult.skipped.length}) فاتورة${bulkPurgeResult.stopped ? '، وأُوقف قبل الباقي' : ''}.`,
                    `Bulk purge finished: (${bulkPurgeResult.succeeded.length}) invoice(s) purged, (${bulkPurgeResult.succeeded.reduce((sum, entry) => sum + entry.deletedItems, 0)}) item(s) deleted, (${bulkPurgeResult.skipped.length}) skipped${bulkPurgeResult.stopped ? ', stopped before the rest' : ''}.`,
                    `مکمل: (${bulkPurgeResult.succeeded.length}) کامیاب، (${bulkPurgeResult.skipped.length}) چھوڑی گئیں۔`
                  )}
                </p>
                {summarizeBulkPurgeSkips(bulkPurgeResult.skipped).map((group) => (
                  <p key={group.reason} className="text-xs rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2">
                    {tr(
                      `تُخطيت (${group.count}): ${group.reason}`,
                      `Skipped (${group.count}): ${group.reason}`,
                      `چھوڑی گئیں (${group.count}): ${group.reason}`
                    )}
                  </p>
                ))}
                <p className="text-xs opacity-85">
                  {tr(
                    'ملخصات الفواتير والمجاميع باقية، والأصناف المحذوفة تظهر بالمزامنة من Google Drive عند فتح التفاصيل أو تصدير التقارير.',
                    'Summaries and totals remain; purged items sync back from Google Drive when details open or reports export.',
                    'خلاصے اور مجموعے باقی ہیں؛ اشیاء Drive سے واپس آ جائیں گی۔'
                  )}
                </p>
              </div>
            )}
            <div className="flex items-center gap-2">
              {!bulkPurgeResult && !bulkPurgeBusy && (
                <button type="button" onClick={() => void handleConfirmBulkPurge()} disabled={purgeablePurchases.length === 0} className="flex-1 min-h-[44px] rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold disabled:opacity-50">
                  {tr(
                    `نعم، تحقق واحذف تفاصيل (${purgeablePurchases.length}) فاتورة`,
                    `Yes, Verify and Purge (${purgeablePurchases.length}) Invoice(s)`,
                    'ہاں، تصدیق کر کے سب کی تفصیل حذف کریں'
                  )}
                </button>
              )}
              {bulkPurgeBusy && (
                <button type="button" onClick={() => { bulkPurgeStopRef.current = true; }} className="flex-1 min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold">
                  {tr('إيقاف بعد الفاتورة الحالية', 'Stop After Current Invoice', 'موجودہ انوائس کے بعد روکیں')}
                </button>
              )}
              <button type="button" onClick={() => setBulkPurgeOpen(false)} disabled={bulkPurgeBusy} className="flex-1 min-h-[44px] rounded-xl border border-[#CDEBDD] dark:border-[#1F5C46] text-sm font-bold text-slate-700 dark:text-slate-200 disabled:opacity-50">
                {bulkPurgeResult
                  ? tr('إغلاق', 'Close', 'بند کریں')
                  : tr('إلغاء', 'Cancel', 'منسوخ کریں')}
              </button>
            </div>
          </div>
        </div>
      )}
      {deletingPurchase && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-3" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0A5C44] border border-[#CDEBDD] dark:border-[#1F5C46] p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-rose-600 dark:text-rose-400">
                {tr('حذف فاتورة المشتريات', 'Delete Purchase Invoice', 'خریداری انوائس حذف کریں')}
              </h3>
              <button
                type="button"
                onClick={() => setDeletingPurchase(null)}
                disabled={deleteBusy}
                className="p-1.5 rounded-lg hover:bg-[#ECFDF5] dark:hover:bg-[#0C6B4F] text-slate-500 disabled:opacity-50"
                aria-label={tr('إغلاق', 'Close', 'بند کریں')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
              {tr(
                `هل أنت متأكد من حذف فاتورة ${deletingPurchase.invoiceNumber || ''} بتاريخ ${deletingPurchase.date} بإجمالي ${formatCurrency(deletingPurchase.totalAmount, currency, language)}؟ سيتم حذف الفاتورة وأصنافها ومرفقاتها نهائياً ولا يمكن التراجع.`,
                `Delete invoice ${deletingPurchase.invoiceNumber || ''} dated ${deletingPurchase.date} totalling ${formatCurrency(deletingPurchase.totalAmount, currency, language)}? The invoice, its items and attachments will be permanently deleted.`,
                'کیا آپ واقعی اس انوائس کو اس کی اشیاء سمیت مستقل طور پر حذف کرنا چاہتے ہیں؟'
              )}
            </p>
            {deleteError && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{deleteError}</span>
              </div>
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleConfirmDeletePurchase()}
                disabled={deleteBusy}
                className="flex-1 min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold disabled:opacity-50"
              >
                {deleteBusy
                  ? tr('جاري الحذف...', 'Deleting...', 'حذف ہو رہا ہے...')
                  : tr('نعم، احذف نهائياً', 'Yes, Delete Permanently', 'ہاں، مستقل حذف کریں')}
              </button>
              <button
                type="button"
                onClick={() => setDeletingPurchase(null)}
                disabled={deleteBusy}
                className="flex-1 min-h-[44px] rounded-xl border border-[#CDEBDD] dark:border-[#1F5C46] text-sm font-bold text-slate-700 dark:text-slate-200 disabled:opacity-50"
              >
                {tr('إلغاء', 'Cancel', 'منسوخ کریں')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

interface InvoiceDetailsPanelProps {
  inv: EnrichedPurchaseInvoice;
  currency: string;
  language: 'ar' | 'en' | 'ur';
  loadingItems: boolean;
  tr: (ar: string, en: string, ur: string) => string;
  archive?: PurchaseArchiveRecord;
  syncedFromDrive?: boolean;
}

const InvoiceDetailsPanel: React.FC<InvoiceDetailsPanelProps> = ({
  inv,
  currency,
  language,
  loadingItems,
  tr,
  archive,
  syncedFromDrive,
}) => {
  const driveOpenMessages = {
    title: tr('رابط Google Drive', 'Google Drive link', 'Google Drive لنک'),
    copied: tr(
      'تم نسخ الرابط. الصقه في تطبيق Google Drive أو في المتصفح لفتح المجلد أو الملف.',
      'Link copied. Paste it into the Google Drive app or your browser to open the folder or file.',
      'لنک کاپی ہو گیا ہے۔ فولڈر یا فائل کھولنے کے لیے اسے Google Drive ایپ یا براؤزر میں پیسٹ کریں۔'
    ),
    copyFailed: tr(
      'تعذّر النسخ التلقائي. انسخ الرابط التالي يدويًا، ثم الصقه في تطبيق Google Drive أو في المتصفح.',
      'Automatic copying failed. Copy the link below manually, then paste it into the Google Drive app or your browser.',
      'خودکار کاپی ناکام ہو گئی۔ نیچے دیا گیا لنک خود کاپی کریں، پھر اسے Google Drive ایپ یا براؤزر میں پیسٹ کریں۔'
    ),
    copy: tr('نسخ الرابط', 'Copy link', 'لنک کاپی کریں'),
    copiedShort: tr('تم نسخ الرابط', 'Link copied', 'لنک کاپی ہو گیا'),
    close: tr('إغلاق', 'Close', 'بند کریں'),
    dir: language === 'en' ? ('ltr' as const) : ('rtl' as const),
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600 dark:text-slate-300">
        <span>
          <strong>{tr('رقم الفاتورة:', 'Invoice #:', 'انوائس نمبر:')}</strong>{' '}
          <span className="font-mono-num">{inv.invoiceNumber}</span>
        </span>
        <span aria-hidden="true">·</span>
        <span>
          <strong>{tr('الفرع:', 'Branch:', 'برانچ:')}</strong> {inv.branchName}
        </span>
        <span aria-hidden="true">·</span>
        <span>
          <strong>{tr('المورد:', 'Supplier:', 'سپلائر:')}</strong> {inv.supplierName}
        </span>
        {inv.createdByName && (
          <>
            <span aria-hidden="true">·</span>
            <span>
              <strong>{tr('أُدخلت بواسطة:', 'Entered By:', 'درج کنندہ:')}</strong>{' '}
              {inv.createdByName}
            </span>
          </>
        )}
        {archive?.archiveStatus === 'archived' && (
          <>
            <span aria-hidden="true">·</span>
            <span className="inline-flex flex-wrap items-center gap-1.5 text-[#0A6649] dark:text-[#08C99B] font-semibold">
              <CloudUpload className="w-3.5 h-3.5" />
              <span>
                {tr('مؤرشفة في Google Drive', 'Archived in Google Drive', 'Google Drive میں آرکائیو شدہ')}
                {archive.driveExcelFileName ? `: ${archive.driveExcelFileName}` : ''}
              </span>
              {archive.driveExcelWebViewLink && (
                <>
                <a
                  href={archive.driveExcelWebViewLink}
                  onClick={(e) => {
                    e.preventDefault();
                    void openGoogleDriveUrl(archive.driveExcelWebViewLink as string, driveOpenMessages);
                  }}
                  target="_blank"
                  rel="noreferrer"
                  className="underline hover:opacity-80"
                >
                  {tr('فتح', 'Open', 'کھولیں')}
                </a>
                <button
                  type="button"
                  onClick={() => {
                    void copyGoogleDriveUrl(
                      archive.driveExcelWebViewLink as string,
                      driveOpenMessages
                    );
                  }}
                  className="underline hover:opacity-80 inline-flex items-center gap-1"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{tr('نسخ الرابط', 'Copy link', 'لنک کاپی کریں')}</span>
                </button>
                </>
              )}
            </span>
          </>
        )}
        {syncedFromDrive && (
          <>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1 text-[#0A6649] dark:text-[#08C99B] font-semibold">
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{tr('الأصناف متزامنة من Google Drive', 'Items synced from Google Drive', 'اشیاء Google Drive سے ہم آہنگ ہیں')}</span>
            </span>
          </>
        )}
        {inv.attachmentsCount > 0 && (
          <>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1 text-[#0E7C5B] dark:text-[#6FD3AE] font-semibold">
              <Paperclip className="w-3.5 h-3.5" />
              <span>
                {inv.attachmentsCount} {tr('مرفق مرتبط', 'attachment(s)', 'منسلک فائل')}
              </span>
            </span>
          </>
        )}
      </div>

      {loadingItems ? (
        <div className="py-4 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
          <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#0E7C5B]" />
          <span>
            {tr('جاري تحميل أصناف الفاتورة...', 'Loading invoice items...', 'انوائس کی اشیاء لوڈ ہو رہی ہیں...')}
          </span>
        </div>
      ) : inv.items.length > 0 ? (
        <div className="overflow-x-auto rounded-xl border border-[#CDEBDD] dark:border-[#1F5C46] bg-white dark:bg-[#0A5C44]">
          <table className="w-full text-start border-collapse text-xs">
            <thead>
              <tr className="bg-[#ECFDF5] dark:bg-[#053F30] border-b border-[#CDEBDD] dark:border-[#1F5C46] text-slate-600 dark:text-slate-300 font-bold">
                <th className="py-2.5 px-3 text-center w-12">#</th>
                <th className="py-2.5 px-3 text-start">{tr('اسم الصنف', 'Item Name', 'شے کا نام')}</th>
                <th className="py-2.5 px-3 text-center">{tr('الكمية', 'Qty', 'مقدار')}</th>
                <th className="py-2.5 px-3 text-end">{tr('سعر الوحدة', 'Unit Price', 'یونٹ قیمت')}</th>
                <th className="py-2.5 px-3 text-end">{tr('الإجمالي', 'Total', 'کل')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DDF3E8] dark:divide-[#1F5C46]/70">
              {inv.items.map((item, idx) => (
                <tr key={item.id || `${inv.id}_${idx}`}>
                  <td className="py-2.5 px-3 text-center font-mono-num text-slate-400">
                    {idx + 1}
                  </td>
                  <td className="py-2.5 px-3 font-semibold text-[#064E3B] dark:text-white">
                    {item.name}
                  </td>
                  <td className="py-2.5 px-3 text-center font-mono-num text-slate-700 dark:text-slate-300">
                    {item.quantity}
                  </td>
                  <td className="py-2.5 px-3 text-end font-mono-num text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {formatCurrency(item.unitPrice, currency, language)}
                  </td>
                  <td className="py-2.5 px-3 text-end font-mono-num font-bold text-[#064E3B] dark:text-white whitespace-nowrap">
                    {formatCurrency(item.total, currency, language)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="p-3 rounded-xl bg-white dark:bg-[#0A5C44] border border-[#CDEBDD] dark:border-[#1F5C46] text-xs text-slate-500 dark:text-slate-400">
          {tr(
            'فاتورة مسجلة بالمبلغ الإجمالي بدون بنود أصناف منفصلة.',
            'Invoice recorded by lump-sum total without separate line items.',
            'انوائس علیحدہ اشیاء کی فہرست کے بغیر مجموعی رقم کے طور پر درج ہے۔'
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-[#CDEBDD] dark:border-[#1F5C46] text-xs">
        <div className="text-slate-600 dark:text-slate-400 max-w-xl">
          {inv.notes ? (
            <span>
              <strong className="text-[#064E3B] dark:text-slate-200">
                {tr('ملاحظات:', 'Notes:', 'نوٹس:')}
              </strong>{' '}
              {inv.notes}
            </span>
          ) : (
            <span>
              {tr(
                'لا توجد ملاحظات إضافية على هذه الفاتورة.',
                'No additional notes on this invoice.',
                'اس انوائس پر کوئی اضافی نوٹس نہیں ہیں۔'
              )}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-4 font-mono-num">
          <span className="text-slate-600 dark:text-slate-300">
            {tr('المجموع:', 'Subtotal:', 'ذیلی کل:')}{' '}
            <strong>{formatCurrency(inv.subtotalAmount, currency, language)}</strong>
          </span>
          <span className="text-[#0A6649] dark:text-[#08C99B]">
            {tr('الخصم:', 'Discount:', 'رعایت:')}{' '}
            <strong>{formatCurrency(inv.discountAmount, currency, language)}</strong>
          </span>
          <span className="text-[#0E7C5B] dark:text-[#6FD3AE]">
            {tr('الضريبة', 'VAT', 'ٹیکس')} ({inv.vatRate}%):{' '}
            <strong>{formatCurrency(inv.vatAmount, currency, language)}</strong>
          </span>
          <span className="text-[#064E3B] dark:text-white font-extrabold">
            {tr('الصافي النهائي:', 'Net Total:', 'حتمی کل:')}{' '}
            {formatCurrency(inv.totalAmount, currency, language)}
          </span>
        </div>
      </div>
    </div>
  );
};
