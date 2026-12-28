import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';
import type { DailySummary, ShiftClosing } from '../types';
import { buildDailySummary, dailySummaryId } from '../utils/dailySummaries';

/**
 * Best-effort daily-summary writes/reads.
 *
 * Summary maintenance must never break closing approval or correction:
 * until the `dailySummaries` rules (and the orgId+date index) are published
 * on the ALEQFAL database, writes/reads are refused and these helpers
 * swallow the error, leaving the existing closings path untouched.
 */

export async function upsertDailySummaryBestEffort(
  db: Firestore,
  closing: ShiftClosing
): Promise<boolean> {
  try {
    const summary = buildDailySummary(closing, new Date().toISOString());
    await setDoc(doc(db, 'dailySummaries', summary.id), summary, { merge: true });
    return true;
  } catch (error) {
    console.warn('Daily summary write skipped (rules/index may be unpublished):', error);
    return false;
  }
}

export async function deleteDailySummaryBestEffort(
  db: Firestore,
  params: { orgId: string; branchId: string; date: string; period: string }
): Promise<boolean> {
  try {
    await deleteDoc(doc(db, 'dailySummaries', dailySummaryId(params)));
    return true;
  } catch (error) {
    console.warn('Daily summary delete skipped:', error);
    return false;
  }
}

/**
 * Summaries for one organization in a date range. Returns [] on any
 * failure (missing rules/index/quota) so reports fall back to closings.
 */
export async function fetchDailySummaries(
  db: Firestore,
  orgId: string,
  fromDate?: string,
  toDate?: string
): Promise<DailySummary[]> {
  try {
    const constraints = [where('orgId', '==', orgId)];
    if (fromDate) constraints.push(where('date', '>=', fromDate));
    if (toDate) constraints.push(where('date', '<=', toDate));
    const snap = await getDocs(query(collection(db, 'dailySummaries'), ...constraints));
    return snap.docs.map((d) => d.data() as DailySummary);
  } catch (error) {
    console.warn('Daily summaries unavailable, reports fall back to closings:', error);
    return [];
  }
}
