/**
 * Purchase Invoice Service — الإقفال | AL EQFAL
 * Handles supplier lookup, strict client+domain validation, and atomic multi-document
 * Firestore batch commits for Purchase Invoices (1..100 subcollection line items,
 * multiple linked attachments, audit log, and role-scoped notification).
 */
import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  where,
  writeBatch,
  type DocumentData,
  type FieldValue,
} from 'firebase/firestore';
import { getSessionCached, setSessionCached, invalidateSessionCache } from './sessionCache';
import { db, OperationType } from '../lib/firebase';
import type {
  AttachmentItem,
  AuditLog,
  AppNotification,
  Branch,
  Purchase,
  PurchasePaymentMethod,
  PurchaseSubLineItem,
  Supplier,
  UserProfile,
} from '../types';
import {
  calculatePurchaseTotals,
  MAX_PURCHASE_ATTACHMENT_BYTES,
  MAX_PURCHASE_INVOICE_ATTACHMENTS,
  MAX_PURCHASE_INVOICE_ITEMS,
  PurchaseCalculations,
  PurchaseLineItemInput,
} from '../utils/accounting';
import { buildPurchaseRecordedNotification } from '../utils/notifications';
import {
  canUserCreatePurchase,
  canUserSelectSupplierForPurchase,
  resolveEffectivePermissions,
  resolvePrimaryAssignedBranchId,
} from '../utils/permissions';

export const ALLOWED_PURCHASE_ATTACHMENT_MIME_PREFIXES = ['image/'] as const;
export const ALLOWED_PURCHASE_ATTACHMENT_EXACT_MIMES = [
  'application/pdf',
] as const;

export const VALID_PAYMENT_METHODS: readonly PurchasePaymentMethod[] = [
  'cash',
  'card',
  'transfer',
  'credit',
] as const;

export interface PurchaseAttachmentDescriptor {
  fileName: string;
  fileSize: number;
  mimeType: string;
  driveFileId?: string;
  driveWebViewLink?: string;
}

export interface PreparePurchaseSubmissionInput {
  userProfile: UserProfile | null | undefined;
  orgId: string;
  currency: string;
  branch: Branch | null | undefined;
  supplier: Supplier | null | undefined;
  date: string;
  invoiceNumber?: string;
  taxNumber?: string;
  paymentMethod: PurchasePaymentMethod;
  items: PurchaseLineItemInput[];
  discountAmount?: number | string;
  vatRate?: number | string;
  notes?: string;
  attachments?: PurchaseAttachmentDescriptor[];
  nowIso?: string;
  purchaseId?: string;
}

export interface PreparedPurchaseSubmission {
  purchase: Purchase;
  subItems: PurchaseSubLineItem[];
  attachments: AttachmentItem[];
  auditLog: AuditLog;
  notification: AppNotification;
  calculations: PurchaseCalculations;
}

const SAFE_FIRESTORE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

export function isValidFirestoreId(id: string | undefined | null): id is string {
  return typeof id === 'string' && SAFE_FIRESTORE_ID_REGEX.test(id);
}

function generateSafeFirestoreId(prefix: string): string {
  const ts = Date.now().toString(36);
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120);
}

function isValidCalendarDateString(dateStr: string): boolean {
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(dateStr)) {
    return false;
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function isAllowedPurchaseAttachmentFile(file: {
  name?: string;
  fileName?: string;
  size?: number;
  fileSize?: number;
  type?: string;
  mimeType?: string;
}): { valid: true; normalizedMime: string; normalizedName: string; size: number } | { valid: false; error: string } {
  const rawName = (file.fileName ?? file.name ?? '').trim();
  if (!rawName) {
    return { valid: false, error: 'اسم الملف المرفق غير صالح.' };
  }
  if (rawName.length > 255) {
    return { valid: false, error: `اسم الملف "${rawName.slice(0, 30)}..." يتجاوز الحد المسموح (255 حرفاً).` };
  }

  const size = typeof file.fileSize === 'number' ? file.fileSize : typeof file.size === 'number' ? file.size : -1;
  if (!Number.isFinite(size) || size < 0) {
    return { valid: false, error: `حجم الملف "${rawName}" غير صالح.` };
  }
  if (size > MAX_PURCHASE_ATTACHMENT_BYTES) {
    return { valid: false, error: `حجم الملف "${rawName}" يتجاوز الحد الأقصى المسموح (50 ميجابايت).` };
  }

  const rawMime = (file.mimeType ?? file.type ?? '').trim().toLowerCase();
  const lowerName = rawName.toLowerCase();
  let effectiveMime = rawMime;

  if (!effectiveMime) {
    if (lowerName.endsWith('.pdf')) effectiveMime = 'application/pdf';
    else if (lowerName.endsWith('.png')) effectiveMime = 'image/png';
    else if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) effectiveMime = 'image/jpeg';
    else if (lowerName.endsWith('.webp')) effectiveMime = 'image/webp';
    else if (lowerName.endsWith('.gif')) effectiveMime = 'image/gif';
    else if (lowerName.endsWith('.heic') || lowerName.endsWith('.heif')) effectiveMime = 'image/heic';
  }

  if (effectiveMime.length > 100) {
    return { valid: false, error: `نوع الملف "${rawName}" غير مدعوم.` };
  }

  const isAllowed =
    ALLOWED_PURCHASE_ATTACHMENT_EXACT_MIMES.includes(effectiveMime as 'application/pdf') ||
    ALLOWED_PURCHASE_ATTACHMENT_MIME_PREFIXES.some((prefix) => effectiveMime.startsWith(prefix));

  if (!isAllowed) {
    return {
      valid: false,
      error: `الملف "${rawName}" غير مدعوم. يُسمح فقط بالصور (JPG/PNG/WEBP) وملفات PDF.`,
    };
  }

  return {
    valid: true,
    normalizedMime: effectiveMime,
    normalizedName: rawName,
    size: Math.floor(size),
  };
}

export function formatPurchaseValidationError(code: string): string {
  if (code === 'items_exceed_max_limit') {
    return `الحد الأقصى المسموح للأصناف في الفاتورة الواحدة هو ${MAX_PURCHASE_INVOICE_ITEMS} صنف.`;
  }
  if (code === 'purchase_items_or_subtotal_required') {
    return 'يجب إضافة صنف واحد على الأقل في الفاتورة.';
  }
  if (code === 'discount_exceeds_subtotal') {
    return 'لا يمكن أن يتجاوز مبلغ الخصم المجموع الفرعي للأصناف.';
  }
  if (code === 'discount_must_be_non_negative' || code === 'invalid_discount') {
    return 'قيمة الخصم يجب أن تكون رقماً غير سالب.';
  }
  if (code === 'discount_precision_exceeded') {
    return 'قيمة الخصم يجب ألا تتجاوز خانتين عشريتين (دقة الهللات).';
  }
  if (code === 'vat_rate_must_be_non_negative' || code === 'invalid_vat_rate') {
    return 'نسبة الضريبة يجب أن تكون رقماً غير سالب.';
  }
  if (code === 'vat_rate_exceeds_100') {
    return 'نسبة الضريبة لا يمكن أن تتجاوز 100%.';
  }
  if (code === 'vat_rate_precision_exceeded') {
    return 'نسبة الضريبة يجب ألا تتجاوز خانتين عشريتين (مثال: 15 أو 5.50).';
  }
  if (code === 'subtotal_exceeds_max' || code === 'total_exceeds_max') {
    return 'إجمالي الفاتورة يتجاوز الحد المسموح به.';
  }

  const rowMatch = /^item_(\d+)_(.+)$/.exec(code);
  if (rowMatch) {
    const rowNum = Number(rowMatch[1]) + 1;
    const reason = rowMatch[2];
    switch (reason) {
      case 'name_required':
        return `السطر رقم ${rowNum}: يرجى إدخال اسم الصنف.`;
      case 'name_too_long':
        return `السطر رقم ${rowNum}: اسم الصنف يتجاوز 200 حرف.`;
      case 'quantity_must_be_positive':
      case 'invalid_quantity':
        return `السطر رقم ${rowNum}: الكمية يجب أن تكون أكبر من صفر.`;
      case 'quantity_exceeds_max':
        return `السطر رقم ${rowNum}: الكمية تتجاوز الحد المسموح.`;
      case 'unit_price_must_be_non_negative':
      case 'invalid_unit_price':
        return `السطر رقم ${rowNum}: سعر الوحدة يجب أن يكون رقماً غير سالب.`;
      case 'unit_price_precision_exceeded':
        return `السطر رقم ${rowNum}: سعر الوحدة يجب ألا يتجاوز خانتين عشريتين (دقة الهللات).`;
      case 'unit_price_exceeds_max':
      case 'total_exceeds_max':
        return `السطر رقم ${rowNum}: المبلغ يتجاوز الحد المسموح.`;
      default:
        return `السطر رقم ${rowNum}: يرجى التحقق من صحة بيانات الصنف.`;
    }
  }

  return 'يرجى التحقق من صحة بيانات الفاتورة قبل الحفظ.';
}

/**
 * Pure domain validator & Firestore payload builder.
 * Mirrors firestore.rules 1-to-1 so unauthorized or malformed writes fail before touching the network.
 */
export function preparePurchaseSubmission(
  input: PreparePurchaseSubmissionInput
): { ok: true; data: PreparedPurchaseSubmission } | { ok: false; error: string; errors: string[] } {
  const { userProfile, orgId, branch, supplier } = input;

  if (!userProfile || userProfile.isActive !== true) {
    return {
      ok: false,
      error: 'حسابك غير مفعل أو غير مصرح له بإجراء هذه العملية.',
      errors: ['inactive_or_missing_user'],
    };
  }

  if (!orgId || userProfile.orgId !== orgId) {
    return {
      ok: false,
      error: 'تعذر التحقق من انتماء المستخدم للمؤسسة.',
      errors: ['org_mismatch'],
    };
  }

  if (!isValidFirestoreId(orgId)) {
    return {
      ok: false,
      error: 'معرّف المؤسسة غير صالح.',
      errors: ['invalid_org_id'],
    };
  }

  if (!canUserCreatePurchase(userProfile)) {
    return {
      ok: false,
      error: 'لا تملك صلاحية إدخال فواتير المشتريات.',
      errors: ['purchase_permission_denied'],
    };
  }

  if (!branch || !branch.id) {
    return {
      ok: false,
      error: 'يرجى اختيار الفرع المرتبط بفاتورة المشتريات.',
      errors: ['branch_required'],
    };
  }

  if (!isValidFirestoreId(branch.id)) {
    return {
      ok: false,
      error: 'معرّف الفرع المختار غير صالح.',
      errors: ['invalid_branch_id'],
    };
  }

  if (branch.orgId !== orgId || branch.isActive === false || branch.lifecycleStatus === 'purged_from_db') {
    return {
      ok: false,
      error: 'الفرع المختار غير نشط أو لا ينتمي لهذه المؤسسة.',
      errors: ['invalid_branch'],
    };
  }

  if (!canUserCreatePurchase(userProfile, branch.id)) {
    return {
      ok: false,
      error: 'غير مصرح لك بإدخال فواتير مشتريات لهذا الفرع. يمكنك الإدخال لفرعك المعيّن فقط.',
      errors: ['branch_scope_denied'],
    };
  }

  if (!supplier || !supplier.id) {
    return {
      ok: false,
      error: 'يرجى اختيار المورد من قائمة الموردين المسجلين.',
      errors: ['supplier_required'],
    };
  }

  if (!isValidFirestoreId(supplier.id)) {
    return {
      ok: false,
      error: 'معرّف المورد المختار غير صالح.',
      errors: ['invalid_supplier_id'],
    };
  }

  if (!canUserSelectSupplierForPurchase(userProfile, supplier)) {
    return {
      ok: false,
      error:
        supplier.isActive !== true
          ? 'لا يمكن استخدام مورد موقوف. يرجى اختيار مورد نشط.'
          : 'غير مصرح لك باختيار هذا المورد أو لا تملك صلاحية عرض الموردين.',
      errors: ['supplier_selection_denied'],
    };
  }

  const cleanDate = (input.date || '').trim();
  if (!isValidCalendarDateString(cleanDate)) {
    return {
      ok: false,
      error: 'تاريخ الفاتورة غير صحيح. يرجى اختيار تاريخ صالح بصيغة YYYY-MM-DD.',
      errors: ['invalid_date'],
    };
  }

  if (!VALID_PAYMENT_METHODS.includes(input.paymentMethod)) {
    return {
      ok: false,
      error: 'طريقة الدفع المختارة غير صالحة.',
      errors: ['invalid_payment_method'],
    };
  }

  const cleanInvoiceNumber = (input.invoiceNumber || '').trim();
  if (cleanInvoiceNumber.length > 80) {
    return {
      ok: false,
      error: 'رقم الفاتورة لا يمكن أن يتجاوز 80 حرفاً.',
      errors: ['invoice_number_too_long'],
    };
  }

  const cleanTaxNumber = (input.taxNumber || '').trim();
  if (cleanTaxNumber.length > 40) {
    return {
      ok: false,
      error: 'الرقم الضريبي لا يمكن أن يتجاوز 40 حرفاً.',
      errors: ['tax_number_too_long'],
    };
  }

  const cleanNotes = (input.notes || '').trim();
  if (cleanNotes.length > 1000) {
    return {
      ok: false,
      error: 'الملاحظات لا يمكن أن تتجاوز 1000 حرف.',
      errors: ['notes_too_long'],
    };
  }

  if (!Array.isArray(input.items) || input.items.length === 0) {
    return {
      ok: false,
      error: 'يجب إضافة صنف واحد على الأقل في جدول الأصناف.',
      errors: ['items_required'],
    };
  }

  if (input.items.length > MAX_PURCHASE_INVOICE_ITEMS) {
    return {
      ok: false,
      error: `الحد الأقصى المسموح به هو ${MAX_PURCHASE_INVOICE_ITEMS} صنف في الفاتورة الواحدة.`,
      errors: ['items_exceed_max_limit'],
    };
  }

  const normalizedItemInputs: PurchaseLineItemInput[] = input.items.map((row, idx) => ({
    id: `item_${idx}`,
    name: row.name,
    quantity: row.quantity,
    unitPrice: row.unitPrice,
  }));

  const calc = calculatePurchaseTotals({
    items: normalizedItemInputs,
    discountAmount: input.discountAmount,
    vatRate: input.vatRate,
    maxItems: MAX_PURCHASE_INVOICE_ITEMS,
  });

  if (!calc.isValid) {
    return {
      ok: false,
      error: formatPurchaseValidationError(calc.errors[0]),
      errors: calc.errors,
    };
  }

  const rawAttachments = input.attachments || [];
  if (rawAttachments.length > MAX_PURCHASE_INVOICE_ATTACHMENTS) {
    return {
      ok: false,
      error: `الحد الأقصى المسموح به للمرفقات في الفاتورة الواحدة هو ${MAX_PURCHASE_INVOICE_ATTACHMENTS} ملفاً.`,
      errors: ['attachments_exceed_max_limit'],
    };
  }

  const nowIso = input.nowIso || new Date().toISOString();
  const purchaseId = input.purchaseId || generateSafeFirestoreId('pur');
  if (!isValidFirestoreId(purchaseId)) {
    return {
      ok: false,
      error: 'معرّف فاتورة المشتريات غير صالح.',
      errors: ['invalid_purchase_id'],
    };
  }
  const actorNameRaw = (userProfile.displayName || userProfile.email || 'مستخدم').trim();
  const actorNameCandidate = actorNameRaw.slice(0, 100).trim();
  const actorName = actorNameCandidate.length >= 2 ? actorNameCandidate : 'مستخدم النظام';
  const safeBranchName = branch.name.trim().slice(0, 120);
  const safeSupplierName = supplier.name.trim().slice(0, 120);

  const attachmentDocs: AttachmentItem[] = [];
  for (let i = 0; i < rawAttachments.length; i += 1) {
    const rawAtt = rawAttachments[i];
    const validated = isAllowedPurchaseAttachmentFile(rawAtt);
    if (!validated.valid) {
      return {
        ok: false,
        error: validated.error,
        errors: [`attachment_${i}_invalid`],
      };
    }
    const cleanDriveFileId = rawAtt.driveFileId?.trim();
    const cleanDriveLink = rawAtt.driveWebViewLink?.trim();
    if (cleanDriveFileId && !/^[a-zA-Z0-9_-]{8,128}$/.test(cleanDriveFileId)) {
      return {
        ok: false,
        error: `معرّف ملف Google Drive للمرفق "${validated.normalizedName}" غير صالح.`,
        errors: [`attachment_${i}_invalid_drive_file_id`],
      };
    }
    if (
      cleanDriveLink &&
      (cleanDriveLink.length > 512 ||
        !/^https:\/\/(drive\.google\.com|docs\.google\.com)\/.*$/.test(cleanDriveLink))
    ) {
      return {
        ok: false,
        error: `رابط Google Drive للمرفق "${validated.normalizedName}" غير صالح.`,
        errors: [`attachment_${i}_invalid_drive_link`],
      };
    }
    const attId = generateSafeFirestoreId(`att_pur_${i}`);
    attachmentDocs.push({
      id: attId,
      orgId,
      branchId: branch.id,
      purchaseId,
      fileName: validated.normalizedName,
      fileSize: validated.size,
      mimeType: validated.normalizedMime,
      fileUrl: cleanDriveLink || '',
      ...(cleanDriveFileId ? { driveFileId: cleanDriveFileId } : {}),
      ...(cleanDriveLink ? { driveWebViewLink: cleanDriveLink } : {}),
      uploadedBy: userProfile.uid,
      uploadedByName: actorName.slice(0, 120),
      uploadedAt: nowIso,
    });
  }

  // Note:
  // - All line items (1..100) are persisted uniformly in `/purchases/{purchaseId}/items/item_0..item_{n-1}`.
  // - All attachments (0..20) are persisted in `/attachments/{attId}` linked via `purchaseId`.
  // - When attachments.length === 1, we also set `attachmentIds: [att0.id]` for single-attachment compatibility.
  const purchase: Purchase = {
    id: purchaseId,
    orgId,
    branchId: branch.id,
    branchName: safeBranchName,
    supplierId: supplier.id,
    supplierName: safeSupplierName,
    ...(cleanTaxNumber ? { taxNumber: cleanTaxNumber } : {}),
    ...(cleanInvoiceNumber ? { invoiceNumber: cleanInvoiceNumber } : {}),
    date: cleanDate,
    amount: calc.subtotalAmount,
    subtotalAmount: calc.subtotalAmount,
    discountAmount: calc.discountAmount,
    vatRate: calc.vatRate,
    vatAmount: calc.vatAmount,
    totalAmount: calc.totalAmount,
    paymentMethod: input.paymentMethod,
    ...(cleanNotes ? { notes: cleanNotes } : {}),
    ...(attachmentDocs.length === 1 ? { attachmentIds: [attachmentDocs[0].id] } : {}),
    createdBy: userProfile.uid,
    createdByName: actorName.slice(0, 120),
    createdByRole: userProfile.role,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const subItems: PurchaseSubLineItem[] = calc.items.map((item, idx) => ({
    id: `item_${idx}`,
    purchaseId,
    orgId,
    branchId: branch.id,
    lineIndex: idx,
    name: item.name,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    total: item.total,
    createdBy: userProfile.uid,
    createdAt: nowIso,
  }));

  const invoiceRefLabel = cleanInvoiceNumber ? `رقم ${cleanInvoiceNumber} ` : '';
  const auditDetails =
    `تسجيل فاتورة مشتريات ${invoiceRefLabel}من المورد "${safeSupplierName}" لفرع "${safeBranchName}" بعدد ${subItems.length} صنف ومرفقات ${attachmentDocs.length} بإجمالي ${calc.totalAmount.toFixed(2)} ${input.currency || 'SAR'}`.slice(
      0,
      1000
    );

  const auditLog: AuditLog = {
    id: generateSafeFirestoreId('log_pur'),
    orgId,
    actorId: userProfile.uid,
    actorName,
    actorRole: userProfile.role,
    action: 'PURCHASE_CREATED',
    targetType: 'purchase',
    targetId: purchaseId,
    details: auditDetails,
    timestamp: nowIso,
  };

  const notification = buildPurchaseRecordedNotification({
    purchaseId,
    orgId,
    branchId: branch.id,
    branchName: safeBranchName,
    supplierName: safeSupplierName,
    totalAmount: calc.totalAmount,
    currency: input.currency || 'SAR',
    actorUid: userProfile.uid,
    actorName,
    actorRole: userProfile.role,
    createdAt: nowIso,
  });

  return {
    ok: true,
    data: {
      purchase,
      subItems,
      attachments: attachmentDocs,
      auditLog,
      notification,
      calculations: calc,
    },
  };
}

function mapPurchaseFirestoreError(
  err: unknown,
  operation: OperationType,
  path: string,
  context?: Record<string, unknown>
): Error {
  const code = (err as any)?.code || '';
  const rawMessage = err instanceof Error ? err.message : String(err);

  console.error('Purchase Firestore Operation Error:', {
    operation,
    path,
    code,
    message: rawMessage,
    ...(context ? { context } : {}),
  });

  if (code === 'permission-denied' || rawMessage.toLowerCase().includes('permission')) {
    return new Error(
      'تم رفض العملية بواسطة قواعد الأمان. يرجى التحقق من صلاحياتك أو حالة الاشتراك أو نشاط المورد والفرع.'
    );
  }
  if (code === 'unavailable' || rawMessage.toLowerCase().includes('network')) {
    return new Error('تعذر الاتصال بالخادم حالياً. يرجى التحقق من الاتصال بالإنترنت والمحاولة مرة أخرى.');
  }
  return new Error(rawMessage || 'حدث خطأ غير متوقع أثناء تنفيذ العملية.');
}

/**
 * Fetches active pre-registered suppliers for the organization according to caller permissions.
 */
export async function fetchSelectableSuppliers(
  userProfile: UserProfile | null | undefined,
  orgId: string
): Promise<Supplier[]> {
  if (!userProfile || !userProfile.isActive || !orgId || userProfile.orgId !== orgId) {
    throw new Error('حسابك غير مصرح له بعرض الموردين.');
  }

  const effective = resolveEffectivePermissions(userProfile);
  if (!effective.canViewSuppliers) {
    throw new Error(
      'لا تملك صلاحية عرض قائمة الموردين المسجلين. يرجى التواصل مع مدير المؤسسة لتفعيل صلاحية «عرض الموردين».'
    );
  }

  const cacheKey = `suppliers:selectable:${orgId}`;
  const cached = getSessionCached<Supplier[]>(cacheKey, 900_000);
  if (cached) return cached;
  try {
    const q = query(collection(db, 'suppliers'), where('orgId', '==', orgId));
    const snap = await getDocs(q);
    const list: Supplier[] = snap.docs
      .map((d) => ({ ...(d.data() as Supplier), id: d.id }))
      .filter((s) => s.orgId === orgId && s.isActive === true)
      .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    setSessionCached(cacheKey, list);
    return list;
  } catch (err) {
    throw mapPurchaseFirestoreError(err, OperationType.LIST, 'suppliers');
  }
}

/**
 * Fetches recent purchase invoices scoped strictly to the user's allowed org/branch scope.
 */
export async function fetchRecentPurchases(
  userProfile: UserProfile | null | undefined,
  orgId: string,
  maxItems = 8
): Promise<Purchase[]> {
  if (!userProfile || !userProfile.isActive || !orgId || userProfile.orgId !== orgId) {
    return [];
  }

  const effective = resolveEffectivePermissions(userProfile);
  if (!effective.canManagePurchases) {
    return [];
  }

  try {
    const constraints = [where('orgId', '==', orgId)];
    if (userProfile.role === 'branch_manager') {
      const assignedBranchId = resolvePrimaryAssignedBranchId(userProfile);
      if (!assignedBranchId) return [];
      constraints.push(where('branchId', '==', assignedBranchId));
    }

    const cacheKey = `purchases:recent:${orgId}:${userProfile.role}:${maxItems}`;
    const cached = getSessionCached<Purchase[]>(cacheKey, 900_000);
    if (cached) return cached;
    let result: Purchase[];
    try {
      // Bounded query: only the newest invoices instead of the whole
      // collection. Needs a composite index (orgId + createdAt); if it is
      // missing this throws and we fall back to the full read below.
      const bounded = query(
        collection(db, 'purchases'),
        ...constraints,
        orderBy('createdAt', 'desc'),
        limit(maxItems)
      );
      const snap = await getDocs(bounded);
      result = snap.docs.map((d) => ({ ...(d.data() as Purchase), id: d.id }));
    } catch {
      // Missing composite index must never read the whole collection
      // just to show the newest few invoices (daily quota).
      const q = query(collection(db, 'purchases'), ...constraints, limit(500));
      const snap = await getDocs(q);
      result = snap.docs
        .map((d) => ({ ...(d.data() as Purchase), id: d.id }))
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .slice(0, maxItems);
    }
    setSessionCached(cacheKey, result);
    return result;
  } catch (err) {
    throw mapPurchaseFirestoreError(err, OperationType.LIST, 'purchases');
  }
}

/**
 * Atomically saves a complete Purchase Invoice:
 * - /purchases/{purchaseId}
 * - /purchases/{purchaseId}/items/item_0 .. item_{n-1} (1..100 items)
 * - /attachments/{attId} (0..20 linked attachments)
 * - /auditLogs/{logId} (PURCHASE_CREATED)
 * - /notifications/{notifId} (PURCHASE_INVOICE_RECORDED)
 * All in ONE Firestore writeBatch (<= 123 writes, well below the 500-op Firestore batch limit).
 */
export async function savePurchaseInvoice(
  input: PreparePurchaseSubmissionInput
): Promise<PreparedPurchaseSubmission> {
  const prepared = preparePurchaseSubmission(input);
  if (!prepared.ok) {
    throw new Error(prepared.error);
  }

  const { purchase, subItems, attachments, auditLog, notification } = prepared.data;

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'purchases', purchase.id), purchase);

    for (const item of subItems) {
      batch.set(doc(db, 'purchases', purchase.id, 'items', item.id), item);
    }

    for (const att of attachments) {
      batch.set(doc(db, 'attachments', att.id), att);
    }

    batch.set(doc(db, 'auditLogs', auditLog.id), auditLog);
    batch.set(doc(db, 'notifications', notification.id), notification);

    await batch.commit();
    invalidateSessionCache('purchases:');
    return prepared.data;
  } catch (err) {
    throw mapPurchaseFirestoreError(err, OperationType.CREATE, `purchases/${purchase.id}`, {
      orgId: purchase.orgId,
      branchId: purchase.branchId,
      supplierId: purchase.supplierId,
      actorRole: purchase.createdByRole,
      itemsCount: subItems.length,
      attachmentsCount: attachments.length,
      totalWrites: 3 + subItems.length + attachments.length,
      collections: [
        'purchases',
        `purchases/items(${subItems.length})`,
        ...(attachments.length > 0 ? [`attachments(${attachments.length})`] : []),
        'auditLogs',
        'notifications',
      ],
    });
  }
}

// ---------------------------------------------------------------------------
// Purchase invoice control (organization manager only): edit + delete.
// Published Firestore rules already allow a manager to update a purchase
// (invoiceNumber/date/amounts/updatedAt) and to create a PURCHASE_UPDATED
// audit log, so editing needs no rules change. Deleting additionally needs
// the small manager-delete rules prepared in
// ~/workspace/aleqfal/purchase-delete-rules.txt (purchases, its items,
// purchaseArchives, and a PURCHASE_DELETED audit log).
// ---------------------------------------------------------------------------

export interface PurchaseInvoiceEditInput {
  userProfile: UserProfile | null | undefined;
  purchase: Purchase;
  invoiceNumber?: string;
  date: string;
  /** New invoice total (السعر/الإجمالي) in major currency units. */
  totalAmount: number | string;
  currency?: string;
  nowIso?: string;
}

export interface PreparedPurchaseInvoiceEdit {
  /** Firestore update payload for /purchases/{id}. */
  fields: Record<string, unknown>;
  auditLog: AuditLog;
  /** Purchase as it will look after the edit (for optimistic UI state). */
  updatedPurchase: Purchase;
}

export function canUserManagePurchaseInvoice(
  userProfile: UserProfile | null | undefined,
  purchase: Pick<Purchase, 'orgId'> | null | undefined
): boolean {
  return (
    !!userProfile &&
    userProfile.isActive === true &&
    userProfile.role === 'manager' &&
    !!purchase &&
    userProfile.orgId === purchase.orgId
  );
}

function toHalalas(value: number): number {
  return Math.round(value * 100);
}

function fromHalalas(value: number): number {
  return value / 100;
}

function actorNameOf(userProfile: UserProfile): string {
  const raw = (userProfile.displayName || userProfile.email || 'مستخدم').trim();
  const candidate = raw.slice(0, 100).trim();
  return candidate.length >= 2 ? candidate : 'مستخدم النظام';
}

/**
 * Pure validator/payload builder for editing a purchase invoice's number,
 * date and total. Mirrors the published canUpdatePurchaseDoc rule: manager
 * of the same org only, amounts stay halala-consistent
 * (total = amount - discount + vat, subtotal = amount, and when vatRate is
 * present vat = round((amount - discount) * vatRate / 100)).
 *
 * When the total changes we first try to keep the existing discount and VAT
 * rate and solve for the new subtotal. If that total is not reachable with
 * the stored VAT rate (or a legacy inline item pins the subtotal), the
 * subtotal is kept and the difference is absorbed into VAT/discount with
 * the VAT rate cleared, so the stored total always equals what was typed.
 */
export function preparePurchaseInvoiceEdit(
  input: PurchaseInvoiceEditInput
): { ok: true; data: PreparedPurchaseInvoiceEdit } | { ok: false; error: string; errors: string[] } {
  const { userProfile, purchase } = input;

  if (!canUserManagePurchaseInvoice(userProfile, purchase)) {
    return {
      ok: false,
      error: 'التحكم بفواتير المشتريات متاح لمدير المؤسسة فقط.',
      errors: ['purchase_manage_permission_denied'],
    };
  }
  if (!isValidFirestoreId(purchase.id)) {
    return { ok: false, error: 'معرّف فاتورة المشتريات غير صالح.', errors: ['invalid_purchase_id'] };
  }

  const cleanDate = (input.date || '').trim();
  if (!isValidCalendarDateString(cleanDate)) {
    return {
      ok: false,
      error: 'تاريخ الفاتورة غير صحيح. يرجى اختيار تاريخ صالح.',
      errors: ['invalid_date'],
    };
  }

  const cleanInvoiceNumber = (input.invoiceNumber || '').trim();
  if (cleanInvoiceNumber.length > 80) {
    return {
      ok: false,
      error: 'رقم الفاتورة لا يمكن أن يتجاوز 80 حرفاً.',
      errors: ['invoice_number_too_long'],
    };
  }

  const totalValue =
    typeof input.totalAmount === 'string'
      ? Number(input.totalAmount.trim())
      : input.totalAmount;
  if (!Number.isFinite(totalValue) || totalValue < 0) {
    return {
      ok: false,
      error: 'إجمالي الفاتورة يجب أن يكون رقماً غير سالب.',
      errors: ['invalid_total_amount'],
    };
  }
  if (Math.abs(totalValue * 100 - toHalalas(totalValue)) > 0.001) {
    return {
      ok: false,
      error: 'إجمالي الفاتورة يجب ألا يتجاوز خانتين عشريتين (دقة الهللات).',
      errors: ['total_precision_exceeded'],
    };
  }
  if (totalValue > 1_000_000_000_000) {
    return { ok: false, error: 'إجمالي الفاتورة يتجاوز الحد المسموح به.', errors: ['total_exceeds_max'] };
  }

  const nowIso = input.nowIso || new Date().toISOString();
  const totalH = toHalalas(totalValue);
  const oldTotalH = toHalalas(
    typeof purchase.totalAmount === 'number' && Number.isFinite(purchase.totalAmount)
      ? purchase.totalAmount
      : 0
  );
  const oldAmountH = toHalalas(
    typeof purchase.amount === 'number' && Number.isFinite(purchase.amount) ? purchase.amount : 0
  );
  const oldDiscountH = toHalalas(
    typeof purchase.discountAmount === 'number' && Number.isFinite(purchase.discountAmount)
      ? purchase.discountAmount
      : 0
  );
  const oldVatH = toHalalas(
    typeof purchase.vatAmount === 'number' && Number.isFinite(purchase.vatAmount)
      ? purchase.vatAmount
      : 0
  );
  const hasVatRate =
    typeof purchase.vatRate === 'number' && Number.isFinite(purchase.vatRate);
  const vatRateH = hasVatRate ? Math.round((purchase.vatRate as number) * 100) : 0;
  // A legacy inline item pins `amount` in the rules (item.total == amount),
  // so the subtotal cannot move for those invoices.
  const hasInlineItem = Array.isArray(purchase.items) && purchase.items.length > 0;

  const fields: Record<string, unknown> = {
    invoiceNumber: cleanInvoiceNumber,
    date: cleanDate,
    updatedAt: nowIso,
  };
  const updatedPurchase: Purchase = {
    ...purchase,
    invoiceNumber: cleanInvoiceNumber || undefined,
    date: cleanDate,
    updatedAt: nowIso,
  };

  if (totalH !== oldTotalH) {
    let amountH: number | null = null;
    let discountH = oldDiscountH;
    let vatH = oldVatH;
    let clearVatRate = false;

    if (!hasInlineItem && hasVatRate && vatRateH >= 0 && vatRateH <= 10000) {
      // Solve net + round(net * vatRateH / 10000) == totalH for net >= 0
      // (monotonic in net, so binary search; some totals are unreachable).
      const totalForNet = (netH: number) =>
        netH + Math.floor((netH * vatRateH + 5000) / 10000);
      let lo = 0;
      let hi = totalH;
      while (lo <= hi) {
        const mid = Math.floor((lo + hi) / 2);
        const value = totalForNet(mid);
        if (value === totalH) {
          amountH = mid + discountH;
          vatH = totalH - mid;
          break;
        }
        if (value < totalH) lo = mid + 1;
        else hi = mid - 1;
      }
    } else if (!hasInlineItem && !hasVatRate) {
      // Keep discount and VAT amount; move the subtotal.
      const candidate = totalH + discountH - vatH;
      if (candidate >= discountH) amountH = candidate;
    }

    if (amountH === null) {
      // Keep the subtotal (and inline items) untouched and absorb the
      // difference into VAT (increase) or discount (decrease).
      amountH = oldAmountH;
      clearVatRate = hasVatRate;
      if (totalH >= amountH - discountH) {
        vatH = totalH - (amountH - discountH);
      } else {
        discountH = amountH - totalH;
        vatH = 0;
      }
    }

    fields.amount = fromHalalas(amountH);
    fields.subtotalAmount = fromHalalas(amountH);
    fields.discountAmount = fromHalalas(discountH);
    fields.vatAmount = fromHalalas(vatH);
    fields.totalAmount = fromHalalas(totalH);
    if (clearVatRate) fields.vatRate = deleteField();

    updatedPurchase.amount = fromHalalas(amountH);
    updatedPurchase.subtotalAmount = fromHalalas(amountH);
    updatedPurchase.discountAmount = fromHalalas(discountH);
    updatedPurchase.vatAmount = fromHalalas(vatH);
    updatedPurchase.totalAmount = fromHalalas(totalH);
    if (clearVatRate) delete updatedPurchase.vatRate;
  }

  const currency = input.currency || 'SAR';
  const changes: string[] = [];
  if ((purchase.invoiceNumber || '') !== cleanInvoiceNumber) {
    changes.push(`رقم الفاتورة من "${purchase.invoiceNumber || '—'}" إلى "${cleanInvoiceNumber || '—'}"`);
  }
  if (purchase.date !== cleanDate) {
    changes.push(`التاريخ من ${purchase.date} إلى ${cleanDate}`);
  }
  if (totalH !== oldTotalH) {
    changes.push(
      `الإجمالي من ${fromHalalas(oldTotalH).toFixed(2)} إلى ${fromHalalas(totalH).toFixed(2)} ${currency}`
    );
  }
  const auditLog: AuditLog = {
    id: generateSafeFirestoreId('log_pur_upd'),
    orgId: purchase.orgId,
    actorId: (userProfile as UserProfile).uid,
    actorName: actorNameOf(userProfile as UserProfile),
    actorRole: (userProfile as UserProfile).role,
    action: 'PURCHASE_UPDATED',
    targetType: 'purchase',
    targetId: purchase.id,
    details: (
      changes.length > 0
        ? `تعديل فاتورة مشتريات (${changes.join('، ')})`
        : 'تعديل فاتورة مشتريات دون تغيير القيم'
    ).slice(0, 1000),
    timestamp: nowIso,
  };

  return { ok: true, data: { fields, auditLog, updatedPurchase } };
}

/**
 * Atomically updates the purchase invoice and writes its PURCHASE_UPDATED
 * audit log. Bumping updatedAt makes an archived invoice show
 * «يحتاج إعادة أرشفة» through the existing sourceUpdatedAt comparison.
 */
export async function updatePurchaseInvoice(
  input: PurchaseInvoiceEditInput
): Promise<PreparedPurchaseInvoiceEdit> {
  const prepared = preparePurchaseInvoiceEdit(input);
  if (!prepared.ok) throw new Error(prepared.error);
  const { fields, auditLog } = prepared.data;
  try {
    const batch = writeBatch(db);
    batch.update(
      doc(db, 'purchases', input.purchase.id),
      fields as Record<string, FieldValue | Partial<DocumentData>>
    );
    batch.set(doc(db, 'auditLogs', auditLog.id), auditLog);
    await batch.commit();
    invalidateSessionCache('purchases:');
    return prepared.data;
  } catch (err) {
    throw mapPurchaseFirestoreError(err, OperationType.UPDATE, `purchases/${input.purchase.id}`);
  }
}

export interface PurchaseInvoiceDeleteInput {
  userProfile: UserProfile | null | undefined;
  purchase: Purchase;
  /** True when a purchaseArchives/{id} record is known to exist. */
  hasArchiveRecord?: boolean;
  /** Item doc ids already loaded on screen; skips the items list query. */
  knownItemIds?: string[];
  /** Attachment doc ids from the invoice; skips the attachments list query. */
  knownAttachmentIds?: string[];
  currency?: string;
  nowIso?: string;
}

export function preparePurchaseInvoiceDeleteAuditLog(
  input: PurchaseInvoiceDeleteInput
): { ok: true; data: AuditLog } | { ok: false; error: string; errors: string[] } {
  const { userProfile, purchase } = input;
  if (!canUserManagePurchaseInvoice(userProfile, purchase)) {
    return {
      ok: false,
      error: 'حذف فواتير المشتريات متاح لمدير المؤسسة فقط.',
      errors: ['purchase_manage_permission_denied'],
    };
  }
  if (!isValidFirestoreId(purchase.id)) {
    return { ok: false, error: 'معرّف فاتورة المشتريات غير صالح.', errors: ['invalid_purchase_id'] };
  }
  const nowIso = input.nowIso || new Date().toISOString();
  const invoiceRef = purchase.invoiceNumber ? `رقم ${purchase.invoiceNumber} ` : '';
  const supplierRef = purchase.supplierName ? `من المورد "${purchase.supplierName}" ` : '';
  return {
    ok: true,
    data: {
      id: generateSafeFirestoreId('log_pur_del'),
      orgId: purchase.orgId,
      actorId: (userProfile as UserProfile).uid,
      actorName: actorNameOf(userProfile as UserProfile),
      actorRole: (userProfile as UserProfile).role,
      action: 'PURCHASE_DELETED',
      targetType: 'purchase',
      targetId: purchase.id,
      details:
        `حذف فاتورة مشتريات ${invoiceRef}${supplierRef}بتاريخ ${purchase.date} بإجمالي ${Number(purchase.totalAmount || 0).toFixed(2)} ${input.currency || 'SAR'}`.slice(
          0,
          1000
        ),
      timestamp: nowIso,
    },
  };
}

/**
 * Deletes a purchase invoice together with its subcollection items, linked
 * attachment records and (when known to exist) its purchaseArchives record,
 * plus a PURCHASE_DELETED audit log, in one batch. Requires the manager
 * delete rules in purchase-delete-rules.txt to be published; until then
 * Firestore denies the batch and nothing is deleted.
 */
export async function deletePurchaseInvoice(
  input: PurchaseInvoiceDeleteInput
): Promise<{ deletedItems: number; deletedAttachments: number }> {
  const prepared = preparePurchaseInvoiceDeleteAuditLog(input);
  if (!prepared.ok) throw new Error(prepared.error);
  const { purchase } = input;
  // Name the failing stage in the error so a rules denial can be traced to
  // the exact read/write instead of guessing from a generic message.
  let stage = 'قراءة أصناف الفاتورة';
  try {
    const itemIds =
      input.knownItemIds ??
      (await getDocs(collection(db, 'purchases', purchase.id, 'items'))).docs.map((d) => d.id);
    stage = 'قراءة مرفقات الفاتورة';
    const attachmentIds =
      input.knownAttachmentIds ??
      (
        await getDocs(
          query(
            collection(db, 'attachments'),
            where('orgId', '==', purchase.orgId),
            where('purchaseId', '==', purchase.id)
          )
        )
      ).docs.map((d) => d.id);
    stage = 'التحقق من سجل الأرشيف';
    // Never delete a purchaseArchives doc that may not exist: the delete
    // rule reads existing().orgId, which errors on a missing doc and
    // denies the whole batch. Verify existence with one read; fall back to
    // the screen's known state only if that read itself is denied.
    let archiveExists = !!input.hasArchiveRecord;
    try {
      archiveExists = (await getDoc(doc(db, 'purchaseArchives', purchase.id))).exists();
    } catch {
      /* keep screen-known state */
    }
    stage = 'تنفيذ الحذف';
    const batch = writeBatch(db);
    itemIds.forEach((id) => batch.delete(doc(db, 'purchases', purchase.id, 'items', id)));
    attachmentIds.forEach((id) => batch.delete(doc(db, 'attachments', id)));
    if (archiveExists) {
      batch.delete(doc(db, 'purchaseArchives', purchase.id));
    }
    batch.delete(doc(db, 'purchases', purchase.id));
    batch.set(doc(db, 'auditLogs', prepared.data.id), prepared.data);
    await batch.commit();
    invalidateSessionCache('purchases:');
    return {
      deletedItems: itemIds.length,
      deletedAttachments: attachmentIds.length,
    };
  } catch (err) {
    const mapped = mapPurchaseFirestoreError(
      err,
      OperationType.DELETE,
      `purchases/${purchase.id}`
    );
    throw new Error(`${mapped.message} (المرحلة: ${stage})`);
  }
}
