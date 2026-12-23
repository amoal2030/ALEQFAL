import assert from 'node:assert/strict';
import test from 'node:test';
import {
  currentBundleName,
  parseLiveBundleName,
  shouldForceUpdate,
} from '../utils/appBuild';

test('parses the live bundle name from built index.html', () => {
  const html =
    '<script type="module" crossorigin src="/ALEQFAL/assets/index-D7rs9GtB.js"></script>';
  assert.equal(parseLiveBundleName(html), 'index-D7rs9GtB.js');
  assert.equal(parseLiveBundleName('<html></html>'), null);
});

test('current bundle name only for hashed entry bundles', () => {
  assert.equal(
    currentBundleName('https://amoal2030.github.io/ALEQFAL/assets/index-abc123.js'),
    'index-abc123.js'
  );
  assert.equal(currentBundleName('http://localhost:5173/src/main.tsx'), null);
});

test('stale bundle forces one reload, never a loop', () => {
  assert.equal(shouldForceUpdate('index-old.js', 'index-new.js', null), true);
  assert.equal(shouldForceUpdate('index-new.js', 'index-new.js', null), false);
  // already reloaded for this live bundle and still stale: do not loop
  assert.equal(
    shouldForceUpdate('index-old.js', 'index-new.js', 'index-new.js'),
    false
  );
  assert.equal(shouldForceUpdate(null, 'index-new.js', null), false);
  assert.equal(shouldForceUpdate('index-old.js', null, null), false);
});
