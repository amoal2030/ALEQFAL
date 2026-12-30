/**
 * Pull-to-refresh for every screen — AL EQFAL.
 *
 * Pulling down from the very top of the page shows a spinner; releasing
 * past the threshold reloads the app so all Firestore listeners re-sync
 * fresh data (served from the persistent local cache first, then the
 * server). A short «تم تحديث البيانات» toast confirms the refresh after
 * the reload. The gesture never starts while typing in a form field,
 * while a modal is open, or inside an inner scrollable area, so unsaved
 * form entries are not lost by an accidental pull.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import {
  PULL_REFRESH_THRESHOLD,
  dampedPullDistance,
  pullGestureDirection,
  shouldTriggerRefresh,
} from '../../utils/pullToRefresh';

const REFRESHED_FLAG = 'aleqfal-pull-refreshed';

function pageScrollTop(): number {
  return Math.max(
    window.scrollY || 0,
    document.scrollingElement?.scrollTop || 0,
    document.documentElement?.scrollTop || 0,
    document.body?.scrollTop || 0
  );
}

function gestureBlocked(target: EventTarget | null): boolean {
  const el = target instanceof Element ? target : null;
  if (el?.closest('input, textarea, select, [contenteditable="true"]')) return true;
  const active = document.activeElement;
  if (active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) return true;
  // Any open modal overlay (fixed inset-0) blocks the gesture.
  if (document.querySelector('.fixed.inset-0')) return true;
  // Inner scrollable areas keep their own scrolling.
  let node: Element | null = el;
  while (node && node !== document.body) {
    if (node instanceof HTMLElement && node.scrollHeight > node.clientHeight + 4) {
      const overflowY = window.getComputedStyle(node).overflowY;
      if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollTop > 0) return true;
    }
    node = node.parentElement;
  }
  return false;
}

export const PullToRefresh: React.FC = () => {
  const { language } = useLanguage();
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const startY = useRef<number | null>(null);
  const rawDy = useRef(0);
  const direction = useRef<'pull' | 'scroll' | 'undecided'>('undecided');
  const refreshingRef = useRef(false);

  // Confirm the refresh once, right after the reload it caused.
  useEffect(() => {
    try {
      if (sessionStorage.getItem(REFRESHED_FLAG) === '1') {
        sessionStorage.removeItem(REFRESHED_FLAG);
        setShowDone(true);
        const timer = setTimeout(() => setShowDone(false), 2500);
        return () => clearTimeout(timer);
      }
    } catch {
      // sessionStorage unavailable: no toast, refresh still worked.
    }
  }, []);

  useEffect(() => {
    const onTouchStart = (e: TouchEvent) => {
      if (refreshingRef.current || e.touches.length !== 1) return;
      if (pageScrollTop() > 0) return;
      if (gestureBlocked(e.target)) return;
      startY.current = e.touches[0].clientY;
      rawDy.current = 0;
      direction.current = 'undecided';
    };

    const onTouchMove = (e: TouchEvent) => {
      if (startY.current === null || refreshingRef.current) return;
      rawDy.current = e.touches[0].clientY - startY.current;
      if (direction.current === 'undecided') {
        direction.current = pullGestureDirection(rawDy.current, pageScrollTop());
      }
      if (direction.current !== 'pull') {
        // Normal scrolling (page down, or back up through the page):
        // release the touch completely and never preventDefault it.
        if (direction.current === 'scroll') startY.current = null;
        setPull(0);
        return;
      }
      if (pageScrollTop() > 0 || rawDy.current <= 0) {
        // Page moved or finger pushed back past the start: hand the
        // gesture back to scrolling so returning up is never blocked.
        startY.current = null;
        direction.current = 'scroll';
        setPull(0);
        return;
      }
      // Own the gesture: stop native overscroll / browser pull-to-refresh.
      e.preventDefault();
      setPull(dampedPullDistance(rawDy.current));
    };

    const onTouchEnd = () => {
      if (startY.current === null) return;
      const dy = direction.current === 'pull' ? rawDy.current : 0;
      startY.current = null;
      direction.current = 'undecided';
      rawDy.current = 0;
      if (shouldTriggerRefresh(dy) && !refreshingRef.current) {
        refreshingRef.current = true;
        setRefreshing(true);
        setPull(PULL_REFRESH_THRESHOLD);
        try {
          sessionStorage.setItem(REFRESHED_FLAG, '1');
        } catch {
          // Reload anyway; only the confirmation toast is lost.
        }
        setTimeout(() => window.location.reload(), 400);
      } else {
        setPull(0);
      }
    };

    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
    };
  }, []);

  const visible = pull > 4 || refreshing;
  const ready = pull >= PULL_REFRESH_THRESHOLD;
  const label = refreshing
    ? language === 'ar'
      ? 'جارٍ التحديث…'
      : 'Refreshing…'
    : ready
      ? language === 'ar'
        ? 'اترك للتحديث'
        : 'Release to refresh'
      : language === 'ar'
        ? 'اسحب لأسفل للتحديث'
        : 'Pull down to refresh';

  return (
    <>
      {visible && (
        <div
          className="fixed top-0 inset-x-0 z-[90] flex justify-center pointer-events-none"
          style={{ transform: `translateY(${Math.max(pull - 44, 8)}px)` }}
          aria-live="polite"
        >
          <div className="flex items-center gap-2 rounded-full bg-[#064E3B] text-white text-xs font-bold px-4 py-2 shadow-2xl border border-[#0E7C5B]/50">
            <span
              className={`inline-block w-4 h-4 rounded-full border-2 border-white/35 border-t-white ${
                refreshing ? 'animate-spin' : ''
              }`}
              style={refreshing ? undefined : { transform: `rotate(${pull * 3}deg)` }}
            />
            <span>{label}</span>
          </div>
        </div>
      )}
      {showDone && !visible && (
        <div className="fixed top-4 inset-x-0 z-[90] flex justify-center pointer-events-none">
          <div className="rounded-full bg-[#064E3B] text-white text-xs font-bold px-4 py-2 shadow-2xl border border-[#0E7C5B]/50">
            {language === 'ar' ? 'تم تحديث البيانات' : 'Data refreshed'}
          </div>
        </div>
      )}
    </>
  );
};
