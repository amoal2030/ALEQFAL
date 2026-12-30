/**
 * Pull-to-refresh guards — AL EQFAL.
 * Gesture math plus source checks that the component is mounted for
 * every screen and cannot fire while typing or with a modal open.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PULL_REFRESH_MAX,
  PULL_REFRESH_THRESHOLD,
  dampedPullDistance,
  pullGestureDirection,
  shouldTriggerRefresh,
} from '../utils/pullToRefresh';

const appTsx = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
const component = readFileSync(
  new URL('../components/common/PullToRefresh.tsx', import.meta.url),
  'utf8'
);
const indexCss = readFileSync(new URL('../index.css', import.meta.url), 'utf8');

let passed = 0;
function runTest(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

runTest('short pull does not refresh, long pull does', () => {
  assert.equal(shouldTriggerRefresh(0), false);
  assert.equal(shouldTriggerRefresh(100), false);
  assert.equal(shouldTriggerRefresh(PULL_REFRESH_THRESHOLD * 2), true);
  assert.equal(shouldTriggerRefresh(400), true);
});

runTest('pull distance is damped and capped', () => {
  assert.equal(dampedPullDistance(-50), 0);
  assert.equal(dampedPullDistance(100), 50);
  assert.equal(dampedPullDistance(10000), PULL_REFRESH_MAX);
});

runTest('mounted once at app root so every screen gets it', () => {
  assert.match(appTsx, /<PullToRefresh \/>/);
});

runTest('only from page top, blocked while typing or modal open', () => {
  assert.match(component, /pageScrollTop\(\) > 0/);
  assert.match(component, /document\.scrollingElement/);
  assert.match(component, /input, textarea, select/);
  assert.match(component, /fixed\.inset-0/);
});

runTest('release past threshold reloads data and confirms after', () => {
  assert.match(component, /window\.location\.reload\(\)/);
  assert.match(component, /تم تحديث البيانات/);
  assert.doesNotMatch(indexCss, /overscroll-behavior-y: contain/);
  assert.match(indexCss, /overflow-x: clip/);
});

runTest('scrolling back up / page down is never intercepted', () => {
  // Finger first moves up (scroll page down): normal scroll, not pull.
  assert.equal(pullGestureDirection(-40, 0), 'scroll');
  // Finger moves down while already scrolled (returning to top): scroll.
  assert.equal(pullGestureDirection(40, 300), 'scroll');
  // Only a clear downward pull at the very top engages refresh.
  assert.equal(pullGestureDirection(40, 0), 'pull');
  assert.equal(pullGestureDirection(3, 0), 'undecided');
  assert.match(component, /direction\.current !== 'pull'/);
});

console.log(`pullToRefresh: ${passed} passed`);
