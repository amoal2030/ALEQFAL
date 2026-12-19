/**
 * Permanent employee / branch-manager deletion — AL EQFAL
 * Static guards: manager-only, never self/owner/manager, deletes only the
 * users permission document plus an EMPLOYEE_DELETED audit log, and the UI
 * confirms with the person's name and role before deleting.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';

const auth = fs.readFileSync('src/context/AuthContext.tsx', 'utf8');
const ui = fs.readFileSync('src/components/manager/EmployeesManager.tsx', 'utf8');
let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  console.log(`  ✅ ${name}`);
  passed++;
}

const start = auth.indexOf('const deleteEmployeeAccount');
const end = auth.indexOf('const sendEmployeePasswordReset', start);
const fn = auth.slice(start, end);
assert.ok(start > 0 && end > start, 'deleteEmployeeAccount exists');

test('manager-only guard', () => {
  assert.match(fn, /userProfile\.role !== 'manager'/);
});
test('cannot delete self or org owner', () => {
  assert.match(fn, /employeeUid === userProfile\.uid/);
  assert.match(fn, /employeeUid === currentOrg\.ownerId/);
});
test('only staff roles in same org, not released', () => {
  assert.match(fn, /target\.orgId !== currentOrg\.id/);
  assert.match(fn, /\['employee', 'branch_manager', 'supervisor'\]\.includes\(target\.role\)/);
  assert.match(fn, /resolveMemberMembershipStatus\(target\) === 'released'/);
});
test('deletes users doc and writes EMPLOYEE_DELETED audit only', () => {
  assert.match(fn, /batch\.delete\(userRef\)/);
  assert.match(fn, /action: 'EMPLOYEE_DELETED'/);
  assert.doesNotMatch(fn, /batch\.delete\(doc\(db, '(closings|purchases|notifications)'/);
});
test('UI has permanent delete buttons and named confirmation', () => {
  assert.match(ui, /حذف نهائي/);
  assert.match(ui, /type: 'delete'/);
  assert.match(ui, /getUserRoleLabel\(confirmAction\.employee\.role/);
  assert.match(ui, /نعم، احذف نهائياً/);
});

console.log(`employeePermanentDelete: ${passed}/5 passed`);
