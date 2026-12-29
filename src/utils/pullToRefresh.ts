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
