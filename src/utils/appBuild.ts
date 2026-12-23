/**
 * Build identity + stale-bundle detection.
 *
 * The Android app is a WebView wrapper around the GitHub Pages site, and
 * its HTTP cache can keep serving an old index.html (and therefore an old
 * JS bundle) after a fix is published — the user then retries and hits the
 * exact same error. To break that loop the app, on every start, fetches
 * the live index.html bypassing caches, compares the bundle it references
 * with the bundle actually running, and reloads once with a cache-busting
 * query when they differ. The build stamp (Asia/Riyadh, baked at build
 * time) is shown in the dashboard header so the user can confirm he is on
 * the new version.
 */
declare const __APP_BUILD__: string | undefined;

export const APP_BUILD_ID: string =
  typeof __APP_BUILD__ !== 'undefined' && __APP_BUILD__ ? __APP_BUILD__ : 'dev';

/** Extracts the hashed entry bundle file name from built index.html. */
export function parseLiveBundleName(indexHtml: string): string | null {
  const match = indexHtml.match(/assets\/(index-[A-Za-z0-9_-]+\.js)/);
  return match ? match[1] : null;
}

/** Bundle file name of the code currently running, or null in dev. */
export function currentBundleName(moduleUrl: string): string | null {
  const name = moduleUrl.split(/[?#]/)[0].split('/').pop() || '';
  return /^index-[A-Za-z0-9_-]+\.js$/.test(name) ? name : null;
}

export function shouldForceUpdate(
  runningBundle: string | null,
  liveBundle: string | null,
  alreadyReloadedFor: string | null
): boolean {
  if (!runningBundle || !liveBundle) return false;
  if (runningBundle === liveBundle) return false;
  // Reload at most once per live bundle per session: if the wrapper still
  // serves the old shell after the cache-busting reload, looping helps no
  // one and the visible build stamp tells the user where he stands.
  return alreadyReloadedFor !== liveBundle;
}
