/**
 * Pull-to-refresh gesture math — AL EQFAL.
 * Pure helpers so the threshold/damping behaviour is unit-testable.
 */

export const PULL_REFRESH_THRESHOLD = 80;
export const PULL_REFRESH_MAX = 110;

/** Damped pull distance shown by the indicator for a raw finger travel. */
export function dampedPullDistance(rawDy: number): number {
  if (rawDy <= 0) return 0;
  return Math.min(rawDy * 0.5, PULL_REFRESH_MAX);
}

/** Refresh fires only when the damped distance reaches the threshold. */
export function shouldTriggerRefresh(rawDy: number): boolean {
  return dampedPullDistance(rawDy) >= PULL_REFRESH_THRESHOLD;
}

/** First finger travel (px) that locks the gesture direction. */
export const PULL_DIRECTION_LOCK = 8;

/**
 * Direction lock for one touch: 'pull' only when the finger first moves
 * clearly downward while the page is at its very top. Any upward first
 * movement (scrolling the page content down / returning through the page)
 * or any downward movement while already scrolled belongs to normal
 * scrolling and must never be intercepted.
 */
export function pullGestureDirection(
  rawDy: number,
  pageScrollTop: number
): 'pull' | 'scroll' | 'undecided' {
  if (Math.abs(rawDy) < PULL_DIRECTION_LOCK) return 'undecided';
  if (rawDy > 0 && pageScrollTop <= 0) return 'pull';
  return 'scroll';
}
