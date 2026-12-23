import assert from 'node:assert/strict';
import test from 'node:test';
import { pickDeterministicDuplicateFolder } from '../services/unifiedDriveService';
import type { UnifiedDriveRemoteFileMetadata } from '../types/unifiedDrive';

const folder = (
  fileId: string,
  createdTime: string | undefined,
  appProperties: Record<string, string> = {}
): UnifiedDriveRemoteFileMetadata =>
  ({
    fileId,
    fileName: '06',
    mimeType: 'application/vnd.google-apps.folder',
    fileSize: 0,
    parents: ['parent1'],
    trashed: false,
    webViewLink: `https://drive.google.com/drive/folders/${fileId}`,
    appProperties,
    createdTime,
  }) as UnifiedDriveRemoteFileMetadata;

const expected = { orgId: 'org1', branchId: 'br1', role: 'day', date: '2026-12-06' };

test('two identical "06" day folders: oldest wins, archival continues', () => {
  const newer = folder('folderB', '2026-12-20T10:00:00.000Z', { ...expected });
  const older = folder('folderA', '2026-12-18T10:00:00.000Z', { ...expected });
  assert.equal(pickDeterministicDuplicateFolder([newer, older], expected)?.fileId, 'folderA');
  // deterministic regardless of Drive result order
  assert.equal(pickDeterministicDuplicateFolder([older, newer], expected)?.fileId, 'folderA');
});

test('tie on createdTime breaks by fileId; missing createdTime goes last', () => {
  const a = folder('aaa', '2026-12-18T10:00:00.000Z', { ...expected });
  const b = folder('bbb', '2026-12-18T10:00:00.000Z', { ...expected });
  const noDate = folder('000', undefined, { ...expected });
  assert.equal(pickDeterministicDuplicateFolder([b, a], expected)?.fileId, 'aaa');
  assert.equal(pickDeterministicDuplicateFolder([noDate, b], expected)?.fileId, 'bbb');
});

test('conflicting org/branch/date folders are never picked', () => {
  const otherBranch = folder('other', '2026-12-01T00:00:00.000Z', {
    ...expected,
    branchId: 'br2',
  });
  const mine = folder('mine', '2026-12-19T00:00:00.000Z', { ...expected });
  assert.equal(pickDeterministicDuplicateFolder([otherBranch, mine], expected)?.fileId, 'mine');
  assert.equal(pickDeterministicDuplicateFolder([otherBranch], expected), null);
});

test('trashed and non-folder candidates are excluded; empty gives null', () => {
  const trashed = { ...folder('t1', '2026-12-01T00:00:00.000Z', { ...expected }), trashed: true };
  assert.equal(pickDeterministicDuplicateFolder([trashed as any], expected), null);
  assert.equal(pickDeterministicDuplicateFolder([], expected), null);
});
