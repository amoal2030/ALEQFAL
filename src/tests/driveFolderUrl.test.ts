/**
 * Drive folder URL + Android WebView tests — AL EQFAL
 * Branch folder "فتح" buttons must build a valid Drive URL, an Android
 * intent aimed at the Google Drive app for use inside the app WebView
 * (whose wrapper blocks ordinary external https navigation), and a
 * clipboard copy as the fallback if the wrapper intercepts the intent too.
 */
import assert from 'node:assert/strict';
import {
  buildAndroidGoogleDriveIntentUrl,
  buildGoogleDriveFolderUrl,
  copyTextToClipboard,
  isAndroidWebViewUserAgent,
} from '../services/driveService';

let passed = 0;
let failed = 0;

const pending: Promise<void>[] = [];

function runTest(name: string, fn: () => void | Promise<void>) {
  const done = (async () => {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  })().catch((err) => {
    failed += 1;
    console.error(`  ✗ ${name}`);
    console.error(err);
  });
  pending.push(done);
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

runTest('android intent targets Google Drive app and preserves folder URL', () => {
  const url =
    'https://drive.google.com/drive/folders/abc123?authuser=amoal2030%40gmail.com';
  const intent = buildAndroidGoogleDriveIntentUrl(url);
  assert.ok(intent);
  assert.ok(
    intent.startsWith(
      'intent://drive.google.com/drive/folders/abc123?authuser=amoal2030%40gmail.com#Intent;'
    )
  );
  assert.ok(intent.includes('scheme=https;'));
  assert.ok(intent.includes('action=android.intent.action.VIEW;'));
  assert.ok(intent.includes('category=android.intent.category.BROWSABLE;'));
  assert.ok(intent.includes('package=com.google.android.apps.docs;'));
  assert.ok(
    intent.includes(`S.browser_fallback_url=${encodeURIComponent(url)};end`)
  );
});

runTest('android intent rejects non-http URLs', () => {
  assert.equal(buildAndroidGoogleDriveIntentUrl('javascript:alert(1)'), null);
  assert.equal(buildAndroidGoogleDriveIntentUrl('not a url'), null);
});

const fakeDocument = (legacyCopyResult: boolean) => {
  const textarea: any = {
    value: '',
    style: {},
    setAttribute() {},
    focus() {},
    select() {},
    setSelectionRange() {},
    remove() {},
  };
  return {
    textarea,
    doc: {
      createElement: () => textarea,
      body: { appendChild() {} },
      execCommand: () => legacyCopyResult,
    } as any,
  };
};

runTest('clipboard legacy path copies synchronously in WebView', async () => {
  const { doc, textarea } = fakeDocument(true);
  assert.equal(
    await copyTextToClipboard('https://drive.google.com/drive/folders/abc', doc, undefined),
    true
  );
  assert.equal(textarea.value, 'https://drive.google.com/drive/folders/abc');
});

runTest('clipboard API fallback when legacy copy is refused', async () => {
  const { doc } = fakeDocument(false);
  let written = '';
  const copied = await copyTextToClipboard('https://example.com/folder', doc, {
    writeText: async (text: string) => {
      written = text;
    },
  });
  assert.equal(copied, true);
  assert.equal(written, 'https://example.com/folder');
});

runTest('clipboard reports failure when both paths are refused', async () => {
  const { doc } = fakeDocument(false);
  const copied = await copyTextToClipboard('https://example.com/folder', doc, {
    writeText: async () => {
      throw new Error('denied');
    },
  });
  assert.equal(copied, false);
});

await Promise.all(pending);
console.log(`\ndriveFolderUrl: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
