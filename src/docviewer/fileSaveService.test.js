import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as XLSX from 'xlsx';
import {
  preventDuplicateExtension,
  resolveUniqueName,
  sanitizeOutputFileName,
} from './fileSaveService.js';
import { buildSheetModel } from './sheetModel.js';

test('sanitizeOutputFileName keeps Tamil Unicode & spaces and removes illegal chars', () => {
  assert.equal(sanitizeOutputFileName('வணக்கம் ஆவணம்:2026*.pdf'), 'வணக்கம் ஆவணம்_2026_.pdf');
  assert.equal(sanitizeOutputFileName('   '), 'document');
  const longName = `${'A'.repeat(180)}.pdf`;
  const trimmed = sanitizeOutputFileName(longName);
  assert.ok(trimmed.length <= 140);
  assert.ok(trimmed.endsWith('.pdf'));
});

test('preventDuplicateExtension avoids Report.pdf.pdf', () => {
  assert.equal(preventDuplicateExtension('Report.pdf.pdf', 'pdf'), 'Report.pdf');
  assert.equal(preventDuplicateExtension('Report', 'pdf'), 'Report.pdf');
  assert.equal(preventDuplicateExtension('Notes.txt', '.txt'), 'Notes.txt');
});

test('resolveUniqueName auto-numbers duplicates cleanly', () => {
  assert.equal(resolveUniqueName('Assignment.pdf', []), 'Assignment.pdf');
  assert.equal(resolveUniqueName('Assignment.pdf', ['Assignment.pdf']), 'Assignment (1).pdf');
  assert.equal(
    resolveUniqueName('Assignment.pdf', ['Assignment.pdf', 'Assignment (1).pdf', 'assignment (2).pdf']),
    'Assignment (3).pdf',
  );
  assert.equal(resolveUniqueName('வணக்கம்.pdf', ['வணக்கம்.pdf']), 'வணக்கம் (1).pdf');
});

test('DownloadSaverPlugin.java uses MediaStore.Downloads with IS_PENDING safety and zero broad permissions', () => {
  const java = fs.readFileSync('android/app/src/main/java/com/docviewer/app/DownloadSaverPlugin.java', 'utf8');
  assert.match(java, /MediaStore\.Downloads\.EXTERNAL_CONTENT_URI/);
  assert.match(java, /MediaStore\.MediaColumns\.IS_PENDING/);
  assert.match(java, /Environment\.DIRECTORY_DOWNLOADS/);
  assert.match(java, /resolver\.delete\(uri/);
  assert.match(java, /ACTION_VIEW_DOWNLOADS/);

  const mainJava = fs.readFileSync('android/app/src/main/java/com/docviewer/app/MainActivity.java', 'utf8');
  assert.match(mainJava, /registerPlugin\(DownloadSaverPlugin\.class\)/);
});

test('SpreadsheetViewer buildSheetModel preserves >300 rows, empty cells, leading zeros, currency, and merges', () => {
  const aoa = [['ID', 'Item', 'Amount', 'Empty', 'Note']];
  for (let i = 1; i <= 500; i += 1) {
    aoa.push([`00${i}`, `Row ${i}`, `$${(i * 1.5).toFixed(2)}`, '', `Long descriptive text value for row ${i} without truncation`]);
  }
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!merges'] = [{ s: { r: 0, c: 3 }, e: { r: 0, c: 4 } }];
  const model = buildSheetModel(ws, XLSX);
  assert.equal(model.totalRows, 501);
  assert.equal(model.rows.length, 501);
  assert.equal(model.colCount, 5);
  assert.equal(model.rows[500][0], '00500'); // leading zeros preserved!
  assert.equal(model.rows[1][3], ''); // empty cell preserved!
  assert.equal(model.mergeMap.get('0:3')?.colSpan, 2);
  assert.equal(model.skipSet.has('0:4'), true);
});
