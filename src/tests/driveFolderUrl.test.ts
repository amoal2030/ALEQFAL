/**
 * Drive folder URL + Android WebView detection tests — AL EQFAL
 * Branch folder "فتح" buttons must build a valid Drive URL and must be
 * recognised as same-window navigation inside the Android app WebView,
 * where target="_blank" silently does nothing.
 */
import assert from 'node:assert/strict';
import {
  buildGoogleDriveFolderUrl,
  isAndroidWebViewUserAgent,
} from '../services/driveService';

let passed = 0;
let failed = 0;

function runTest(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ✗ ${name}`);
    console.error(err);
  }
}

runTest('fallback URL from folder id', () => {
  assert.equal(
    buildGoogleDriveFolderUrl(undefined, '1AYJwFxU_DdH7gkWYabc'),
    'https://drive.google.com/drive/folders/1AYJwFxU_DdH7gkWYabc'
  );
});

runTest('authuser appended to stored webViewLink', () => {
  const url = buildGoogleDriveFolderUrl(
    'https://drive.google.com/drive/folders/abc123?usp=drivesdk',
    'abc123',
    'amoal2030@gmail.com'
  );
  const parsed = new URL(url);
  assert.equal(parsed.pathname, '/drive/folders/abc123');
  assert.equal(parsed.searchParams.get('authuser'), 'amoal2030@gmail.com');
  assert.equal(parsed.searchParams.get('usp'), 'drivesdk');
});

runTest('android webview user agent detected', () => {
  assert.equal(
    isAndroidWebViewUserAgent(
      'Mozilla/5.0 (Linux; Android 14; SM-S928B Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.43 Mobile Safari/537.36'
    ),
    true
  );
});

runTest('chrome android user agent is not webview', () => {
  assert.equal(
    isAndroidWebViewUserAgent(
      'Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.43 Mobile Safari/537.36'
    ),
    false
  );
});

console.log(`\ndriveFolderUrl: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
