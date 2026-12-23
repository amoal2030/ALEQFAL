import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyArchiveFailure, isDriveSessionFailure } from '../services/archiveFailure';

test('quota exhaustion is explained with the renewal step', () => {
  const d = classifyArchiveFailure(new Error('resource-exhausted: Quota exceeded.'));
  assert.equal(d.kind, 'quota');
  assert.match(d.ar, /11 صباحًا/);
});

test('firestore permission rejection is named', () => {
  const d = classifyArchiveFailure(
    'رُفع الملف إلى Google Drive لكن رُفض تسجيل الأرشفة في Firestore (إنشاء سجل purchaseArchives): Missing or insufficient permissions.'
  );
  assert.equal(d.kind, 'firestore-permission');
});

test('expired Drive session asks for re-authorization and is retryable', () => {
  const err = new Error('[401] انتهت صلاحية رمز تفويض Google Drive أثناء الرفع. يرجى إعادة التفويض.');
  assert.equal(classifyArchiveFailure(err).kind, 'drive-session');
  assert.equal(isDriveSessionFailure(err), true);
});

test('drive 403 and network failures are distinguished', () => {
  assert.equal(classifyArchiveFailure('[403] تم رفض الصلاحية أثناء الرفع').kind, 'drive-permission');
  assert.equal(classifyArchiveFailure(new Error('Failed to fetch')).kind, 'network');
});

test('unknown errors keep the raw reason visible', () => {
  const d = classifyArchiveFailure(new Error('بيانات الفرع المرتبط غير متوفرة'));
  assert.equal(d.kind, 'other');
  assert.match(d.ar, /بيانات الفرع/);
  assert.equal(classifyArchiveFailure('').kind, 'other');
});
