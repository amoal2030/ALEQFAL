import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import * as fs from 'fs';

/**
 * Firestore emulator security tests for purchaseArchives/{purchaseId},
 * mirroring closingArchives: manager-only Drive archival writes,
 * role/branch-scoped reads, no tenant deletes.
 * Run: firebase emulators:exec --only firestore \
 *   --project aleqfal-purchase-archives-tests \
 *   "npx tsx src/tests/purchaseArchivesEmulatorRules.test.ts"
 */

const HASH = 'a'.repeat(64);
const DRIVE_FILE = '1AbCdEf_GhIjKl-MnOpQrStUvWxYz0123456789';
const DRIVE_FOLDER = '1MonthFolder_2026_11-AbCdEfGhIjKl';

function archivedPayload(purchaseId: string, overrides: Record<string, unknown> = {}) {
  return {
    purchaseId,
    orgId: 'org_main',
    branchId: 'br_01',
    yearMonth: '2026-11',
    archiveStatus: 'archived',
    driveExcelFileId: DRIVE_FILE,
    driveExcelFileName: 'مشتريات-2026-11-10-INV-1-v1.xlsx',
    driveExcelWebViewLink: 'https://drive.google.com/file/d/x/view',
    driveMonthFolderId: DRIVE_FOLDER,
    drivePayloadHash: HASH,
    driveRevision: 1,
    sourceUpdatedAt: '2026-11-10T08:00:00Z',
    archivedAt: '2026-11-10T09:00:00Z',
    archivedBy: 'mgr_01',
    updatedAt: '2026-11-10T09:00:00Z',
    ...overrides,
  };
}

async function runPurchaseArchivesTestSuite() {
  const rulesContent = fs.readFileSync('firestore.rules', 'utf8');
  const envHost = process.env.FIRESTORE_EMULATOR_HOST;
  const [host, rawPort] = envHost ? envHost.split(':') : ['127.0.0.1', '8080'];

  const testEnv: RulesTestEnvironment = await initializeTestEnvironment({
    projectId: 'aleqfal-purchase-archives-tests',
    firestore: { rules: rulesContent, host, port: Number(rawPort) || 8080 },
  });

  await testEnv.clearFirestore();

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await db.doc('organizations/org_main').set({
      id: 'org_main',
      name: 'مؤسسة الإقفال الرئيسية',
      ownerId: 'mgr_01',
      currency: 'SAR',
      createdAt: '2026-11-01T00:00:00Z',
    });
    await db.doc('organizations/org_other').set({
      id: 'org_other',
      name: 'مؤسسة أخرى معزولة',
      ownerId: 'mgr_other',
      currency: 'SAR',
      createdAt: '2026-11-01T00:00:00Z',
    });
    await db.doc('users/mgr_01').set({
      uid: 'mgr_01',
      orgId: 'org_main',
      displayName: 'مدير المؤسسة',
      role: 'manager',
      isActive: true,
      createdAt: '2026-11-01T00:00:00Z',
    });
    await db.doc('users/mgr_other').set({
      uid: 'mgr_other',
      orgId: 'org_other',
      displayName: 'مدير مؤسسة أخرى',
      role: 'manager',
      isActive: true,
      createdAt: '2026-11-01T00:00:00Z',
    });
    await db.doc('users/bm_01').set({
      uid: 'bm_01',
      orgId: 'org_main',
      branchId: 'br_01',
      displayName: 'مدير الفرع الأول',
      role: 'branch_manager',
      isActive: true,
      createdAt: '2026-11-01T00:00:00Z',
    });
    await db.doc('users/emp_01').set({
      uid: 'emp_01',
      orgId: 'org_main',
      branchId: 'br_01',
      displayName: 'موظف الفرع الأول',
      role: 'employee',
      isActive: true,
      createdAt: '2026-11-01T00:00:00Z',
    });
    await db.doc('branches/br_01').set({
      id: 'br_01',
      orgId: 'org_main',
      name: 'الفرع الأول',
      isActive: true,
    });
    await db.doc('purchases/pur_01').set({
      id: 'pur_01',
      orgId: 'org_main',
      branchId: 'br_01',
      supplierId: 'sup_01',
      invoiceNumber: 'INV-1',
      date: '2026-11-10',
      amount: 100,
      totalAmount: 100,
      paymentMethod: 'cash',
      createdBy: 'mgr_01',
      createdByRole: 'manager',
      createdAt: '2026-11-10T08:00:00Z',
      updatedAt: '2026-11-10T08:00:00Z',
    });
  });

  const mgrDb = testEnv.authenticatedContext('mgr_01').firestore();
  const otherMgrDb = testEnv.authenticatedContext('mgr_other').firestore();
  const bmDb = testEnv.authenticatedContext('bm_01').firestore();
  const empDb = testEnv.authenticatedContext('emp_01').firestore();

  let passed = 0;
  const check = async (name: string, fn: () => Promise<unknown>) => {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  await check('manager creates archived purchase record', () =>
    assertSucceeds(mgrDb.doc('purchaseArchives/pur_01').set(archivedPayload('pur_01')))
  );
  await check('branch manager of the branch can read it', () =>
    assertSucceeds(bmDb.doc('purchaseArchives/pur_01').get())
  );
  await check('employee cannot read purchase archive', () =>
    assertFails(empDb.doc('purchaseArchives/pur_01').get())
  );
  await check('other organization manager cannot read it', () =>
    assertFails(otherMgrDb.doc('purchaseArchives/pur_01').get())
  );
  await check('branch manager cannot write archive records', () =>
    assertFails(
      bmDb
        .doc('purchaseArchives/pur_01')
        .set(archivedPayload('pur_01', { archivedBy: 'bm_01' }), { merge: true })
    )
  );
  await check('manager re-archives with revision bump', () =>
    assertSucceeds(
      mgrDb.doc('purchaseArchives/pur_01').set(
        archivedPayload('pur_01', {
          driveRevision: 2,
          previousDriveExcelFileId: DRIVE_FILE,
          driveExcelFileId: '1ZyXwVu_TsRqPo-NmLkJiHgFeDcBa9876543210',
          drivePayloadHash: 'b'.repeat(64),
          sourceUpdatedAt: '2026-11-11T08:00:00Z',
          archivedAt: '2026-11-11T09:00:00Z',
          updatedAt: '2026-11-11T09:00:00Z',
        })
      )
    )
  );
  await check('manager cannot delete purchase archive', () =>
    assertFails(mgrDb.doc('purchaseArchives/pur_01').delete())
  );
  await check('archive for mismatched branch is rejected', () =>
    assertFails(
      mgrDb.doc('purchaseArchives/pur_02').set(archivedPayload('pur_02', { branchId: 'br_02' }))
    )
  );

  console.log(`\nAll ${passed} purchaseArchives rules tests passed.`);
  await testEnv.cleanup();
}

runPurchaseArchivesTestSuite().catch((err) => {
  console.error(err);
  process.exit(1);
});
