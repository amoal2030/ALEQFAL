/**
 * Turns a raw purchase/closing archival error into a plain-language reason
 * plus the one next step, so a «فشل الأرشفة» badge is never unexplained.
 * The raw message is kept for diagnosis (shown after the plain reason).
 */
export type ArchiveFailureKind =
  | 'quota'
  | 'firestore-permission'
  | 'drive-session'
  | 'drive-permission'
  | 'network'
  | 'other';

export interface ArchiveFailureDescription {
  kind: ArchiveFailureKind;
  ar: string;
  en: string;
  ur: string;
  raw: string;
}

export const classifyArchiveFailure = (rawInput: unknown): ArchiveFailureDescription => {
  const raw = String(
    (rawInput as any)?.message || rawInput || ''
  ).trim();
  const lower = raw.toLowerCase();

  if (
    lower.includes('resource-exhausted') ||
    lower.includes('quota') ||
    raw.includes('حصة القراءات') ||
    raw.includes('استنفدت الحصة') ||
    raw.includes('تجاوزت الحد')
  ) {
    return {
      kind: 'quota',
      ar: 'السبب: استُنفدت حصة قراءات قاعدة البيانات المجانية اليوم. انتظر تجددها قرابة 11 صباحًا ثم اضغط «أرشفة في Google Drive» من جديد.',
      en: 'Reason: today\'s free database read quota is exhausted. Wait for it to renew around 11 AM, then press "Archive to Google Drive" again.',
      ur: 'وجہ: آج کا مفت ڈیٹا بیس کوٹہ ختم ہو گیا ہے۔ صبح 11 بجے تجدید کے بعد دوبارہ کوشش کریں۔',
      raw,
    };
  }

  if (
    lower.includes('permission-denied') ||
    lower.includes('missing or insufficient permissions') ||
    raw.includes('رُفض تسجيل الأرشفة في Firestore')
  ) {
    return {
      kind: 'firestore-permission',
      ar: 'السبب: رفضت قاعدة البيانات تسجيل الأرشفة (صلاحيات). الملف قد يكون وصل Drive لكن التسجيل لم يتم؛ أعد المحاولة، وإن تكرر أرسل صورة هذه الرسالة.',
      en: 'Reason: the database rejected recording the archive (permissions). The file may have reached Drive but was not recorded; retry, and if it repeats send a screenshot of this message.',
      ur: 'وجہ: ڈیٹا بیس نے آرکائیو ریکارڈ مسترد کر دیا (اجازت)۔ دوبارہ کوشش کریں۔',
      raw,
    };
  }

  if (
    lower.includes('[401]') ||
    lower.includes('401') ||
    raw.includes('انتهت صلاحية جلسة') ||
    raw.includes('انتهت صلاحية رمز') ||
    raw.includes('إعادة التفويض') ||
    lower.includes('popup') ||
    lower.includes('oauth')
  ) {
    return {
      kind: 'drive-session',
      ar: 'السبب: انتهت جلسة تفويض Google Drive أو أُغلقت نافذة التفويض. اضغط «أرشفة في Google Drive» من جديد ووافق على نافذة Google التي تظهر.',
      en: 'Reason: the Google Drive authorization session expired or its window was closed. Press "Archive to Google Drive" again and approve the Google window.',
      ur: 'وجہ: Google Drive اجازت کا سیشن ختم ہو گیا۔ دوبارہ دبائیں اور Google ونڈو منظور کریں۔',
      raw,
    };
  }

  if (lower.includes('[403]') || lower.includes('403') || raw.includes('تم رفض الصلاحية أثناء')) {
    return {
      kind: 'drive-permission',
      ar: 'السبب: رفض Google Drive الصلاحية لحساب الرفع الحالي. تأكد أنك داخل بحساب مالك المؤسسة المرتبط بـ Drive ثم أعد المحاولة.',
      en: 'Reason: Google Drive refused permission for the current upload account. Make sure you are signed in as the organization owner linked to Drive, then retry.',
      ur: 'وجہ: Google Drive نے موجودہ اکاؤنٹ کی اجازت مسترد کر دی۔ مالک اکاؤنٹ سے داخل ہو کر دوبارہ کوشش کریں۔',
      raw,
    };
  }

  if (
    lower.includes('failed to fetch') ||
    lower.includes('network') ||
    lower.includes('offline') ||
    lower.includes('unavailable') ||
    lower.includes('timeout')
  ) {
    return {
      kind: 'network',
      ar: 'السبب: انقطع الاتصال أثناء الرفع. تأكد من الإنترنت ثم اضغط «أرشفة في Google Drive» من جديد.',
      en: 'Reason: the connection dropped during upload. Check your internet, then press "Archive to Google Drive" again.',
      ur: 'وجہ: اپ لوڈ کے دوران کنکشن ٹوٹ گیا۔ انٹرنیٹ چیک کر کے دوبارہ کوشش کریں۔',
      raw,
    };
  }

  return {
    kind: 'other',
    ar: raw
      ? `السبب: ${raw}`
      : 'السبب غير معروف. أعد المحاولة، وإن تكرر الفشل أرسل صورة الشاشة.',
    en: raw ? `Reason: ${raw}` : 'Unknown reason. Retry, and if it repeats send a screenshot.',
    ur: raw ? `وجہ: ${raw}` : 'نامعلوم وجہ۔ دوبارہ کوشش کریں۔',
    raw,
  };
};

/** True when a fresh Drive authorization + one retry can plausibly fix it. */
export const isDriveSessionFailure = (rawInput: unknown): boolean =>
  classifyArchiveFailure(rawInput).kind === 'drive-session';
