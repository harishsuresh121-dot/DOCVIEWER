import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FOLDER_COLORS,
  collectSubtreeFolderIds,
  folderColorHex,
  getFolderPath,
  getFolderPathString,
  getFolderStats,
  isDescendantFolder,
  resolveCopyName,
  validateFolderName,
} from './folderOps.js';

const sampleFolders = [
  { id: 'f-root-1', name: 'College', parentId: null, color: 'orange' },
  { id: 'f-sub-1', name: 'Semester 1', parentId: 'f-root-1', color: 'blue' },
  { id: 'f-sub-2', name: 'Notes', parentId: 'f-sub-1', color: 'green' },
  { id: 'f-root-2', name: 'தமிழ் ஆவணங்கள்', parentId: null, color: 'gold' },
];

const sampleFiles = [
  { id: 'd1', name: 'syllabus.pdf', folderId: 'f-root-1', size: 1000 },
  { id: 'd2', name: 'math.pdf', folderId: 'f-sub-1', size: 2500 },
  { id: 'd3', name: 'unit1.docx', folderId: 'f-sub-2', size: 500 },
  { id: 'd4', name: 'loose.txt', folderId: null, size: 100 },
];

test('FOLDER_COLORS exposes 6 valid colors with hex fallback', () => {
  assert.equal(FOLDER_COLORS.length, 6);
  assert.equal(folderColorHex('blue'), '#3B82F6');
  assert.equal(folderColorHex('unknown'), '#FF6500');
});

test('validateFolderName accepts English and Tamil Unicode names', () => {
  assert.deepEqual(validateFolderName('  Invoices 2026  ', sampleFolders), { ok: true, name: 'Invoices 2026' });
  assert.deepEqual(validateFolderName('கல்லூரி குறிப்புகள்', sampleFolders), { ok: true, name: 'கல்லூரி குறிப்புகள்' });
});

test('validateFolderName rejects empty, overlong, invalid chars, and same-level duplicates', () => {
  assert.equal(validateFolderName('   ', sampleFolders).ok, false);
  assert.equal(validateFolderName('a'.repeat(81), sampleFolders).ok, false);
  assert.equal(validateFolderName('Bad/Name', sampleFolders).ok, false);
  assert.equal(validateFolderName('Bad*Name', sampleFolders).ok, false);
  assert.equal(validateFolderName('college', sampleFolders, { parentId: null }).ok, false);
  // Same name under a DIFFERENT parent is allowed
  assert.equal(validateFolderName('College', sampleFolders, { parentId: 'f-root-1' }).ok, true);
  // Renaming a folder to its own name (excludeId) is allowed
  assert.equal(validateFolderName('College', sampleFolders, { parentId: null, excludeId: 'f-root-1' }).ok, true);
});

test('getFolderPath builds ordered breadcrumb chain and handles cycles gracefully', () => {
  const path = getFolderPath('f-sub-2', sampleFolders);
  assert.deepEqual(path.map((f) => f.name), ['College', 'Semester 1', 'Notes']);
  assert.equal(getFolderPathString('f-sub-2', sampleFolders), 'College / Semester 1 / Notes');
  assert.equal(getFolderPathString(null, sampleFolders), 'Library Root');

  const cyclic = [
    { id: 'a', name: 'A', parentId: 'b' },
    { id: 'b', name: 'B', parentId: 'a' },
  ];
  assert.equal(getFolderPath('a', cyclic).length, 2);
});

test('isDescendantFolder blocks self-move and descendant-move', () => {
  assert.equal(isDescendantFolder('f-root-1', 'f-root-1', sampleFolders), true);
  assert.equal(isDescendantFolder('f-sub-1', 'f-root-1', sampleFolders), true);
  assert.equal(isDescendantFolder('f-sub-2', 'f-root-1', sampleFolders), true);
  assert.equal(isDescendantFolder('f-root-2', 'f-root-1', sampleFolders), false);
  assert.equal(isDescendantFolder('f-root-1', 'f-sub-2', sampleFolders), false);
  assert.equal(isDescendantFolder(null, 'f-root-1', sampleFolders), false);
});

test('collectSubtreeFolderIds gathers folder plus all nested descendants', () => {
  const ids = collectSubtreeFolderIds('f-root-1', sampleFolders);
  assert.deepEqual(ids.sort(), ['f-root-1', 'f-sub-1', 'f-sub-2'].sort());
  assert.deepEqual(collectSubtreeFolderIds('f-root-2', sampleFolders), ['f-root-2']);
});

test('getFolderStats calculates recursive file count, subfolder count, and total size', () => {
  const stats = getFolderStats('f-root-1', sampleFolders, sampleFiles);
  assert.deepEqual(stats, {
    fileCount: 3,
    subfolderCount: 2,
    directSubfolders: 1,
    totalBytes: 4000,
  });
  assert.deepEqual(getFolderStats('f-sub-2', sampleFolders, sampleFiles), {
    fileCount: 1,
    subfolderCount: 0,
    directSubfolders: 0,
    totalBytes: 500,
  });
});

test('resolveCopyName prevents filename collisions case-insensitively', () => {
  assert.equal(resolveCopyName('Report.pdf', ['Other.pdf']), 'Report.pdf');
  assert.equal(resolveCopyName('Report.pdf', ['report.pdf']), 'Report (1).pdf');
  assert.equal(resolveCopyName('Report.pdf', ['Report.pdf', 'Report (1).pdf']), 'Report (2).pdf');
  assert.equal(resolveCopyName('README', ['README']), 'README (1)');
});
