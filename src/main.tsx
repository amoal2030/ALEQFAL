import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {
  currentBundleName,
  parseLiveBundleName,
  shouldForceUpdate,
} from './utils/appBuild';

const baseUrl = import.meta.env.BASE_URL || '/';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const swUrl = `${baseUrl}sw.js`;
    navigator.serviceWorker
      .register(swUrl, { scope: baseUrl })
      .then((registration) => registration.update().catch(() => undefined))
      .catch((error) => {
        console.warn('Service Worker registration notice:', error);
      });
  });
}

/**
 * Stale-bundle guard: the Android WebView can keep serving a cached
 * index.html after a fix is published, so the user retries on the old
 * bundle and sees the same error. Compare the running bundle with the one
 * the live index.html references (fetched bypassing every cache) and
 * reload once with a cache-busting query when they differ.
 */
async function forceUpdateIfStaleBundle(): Promise<void> {
  try {
    const running = currentBundleName(import.meta.url);
    if (!running) return; // dev server: nothing to compare
    const res = await fetch(`${baseUrl}index.html?check=${Date.now()}`, {
      cache: 'no-store',
      credentials: 'same-origin',
    });
    if (!res.ok) return;
    const live = parseLiveBundleName(await res.text());
    const guardKey = 'aleqfal-forced-update-for';
    let alreadyReloadedFor: string | null = null;
    try {
      alreadyReloadedFor = sessionStorage.getItem(guardKey);
    } catch {
      // sessionStorage may be unavailable in some WebViews; the reload
      // below is still safe because the cache-busting query changes.
    }
    if (!shouldForceUpdate(running, live, alreadyReloadedFor)) return;
    try {
      sessionStorage.setItem(guardKey, live as string);
    } catch {
      // ignore: worst case one extra reload next start
    }
    if ('caches' in window) {
      const keys = await caches.keys().catch(() => [] as string[]);
      await Promise.all(keys.map((key) => caches.delete(key).catch(() => false)));
    }
    const url = new URL(window.location.href);
    url.searchParams.set('v', (live as string).replace(/\.js$/, ''));
    window.location.replace(url.toString());
  } catch {
    // Offline or fetch blocked: keep running the current bundle.
  }
}

void forceUpdateIfStaleBundle();

createRoot(document.getElementById('root')!).render(<App />);
