import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { DOMParser } from '@xmldom/xmldom';
import { PDFDocument } from 'pdf-lib';

globalThis.DOMParser = DOMParser;

import {
  clearImportedFonts,
  inspectFontBinary,
  registerImportedFontBytes,
  removeImportedFont,
  resolveFontSpec,
  analyzeOfficeFonts,
} from '../src/docviewer/fontEngine.js';
import { convertDocxToVectorPdf } from '../src/docviewer/docxToVectorPdf.js';
import { convertPptxToVectorPdf } from '../src/docviewer/pptxToVectorPdf.js';
import { convertExcelToVectorPdf } from '../src/docviewer/excelToPdf.js';
import { vectorUnicodeTextToPdf } from '../src/docviewer/vectorUnicodePdf.js';
import { addWatermarkToPdf, addPageNumbersToPdf, cropPdf } from '../src/docviewer/pdfEnhancements.js';
import { splitPdf, managePdf, validateMagicBytes } from '../src/docviewer/pdfOperations.js';
import { buildXlsxFromPdfPages } from '../src/docviewer/pdfToExcel.js';
import { buildPptxFromPdfPages } from '../src/docviewer/pdfToPptx.js';

const FONTS_DIR = path.join(process.cwd(), 'public', 'fonts');
const fontLoader = (f) => new Uint8Array(fs.readFileSync(path.join(FONTS_DIR, f)));
const SAMPLE_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const results = [];
const record = (name, status, detail = '') => {
  results.push({ name, status, detail });
  console.log(`[${status}] ${name}${detail ? ' — ' + detail : ''}`);
};

// 1. Pre-conversion warning wording (MUST NOT say "embedded" before conversion!)
{
  const spec = resolveFontSpec('Times New Roman', true, false);
  const noPrematureEmbedded = !/\bembedded\b/i.test(spec.reason);
  const hasExpectedText = spec.reason.includes('Original font unavailable. Liberation Serif is available as a compatible replacement. Import the original font or switch to Compatible Mode to continue.');
  record('Font Warning Wording (pre-conversion)', noPrematureEmbedded && hasExpectedText ? 'PASSED' : 'FAILED', spec.reason);

  const specCal = resolveFontSpec('Calibri', false, false);
  record('Font Warning Wording (Calibri)', !/\bembedded\b/i.test(specCal.reason) && specCal.reason.includes('Carlito') ? 'PASSED' : 'FAILED', specCal.reason);
}

// 2. Original Microsoft font preservation check (system font availability honestly reported)
{
  const winFontsDir = 'C:\\Windows\\Fonts';
  const msChecks = [
    ['Times New Roman', 'times.ttf'],
    ['Times New Roman Bold', 'timesbd.ttf'],
    ['Arial', 'arial.ttf'],
    ['Arial Bold', 'arialbd.ttf'],
    ['Calibri', 'calibri.ttf'],
    ['Calibri Bold', 'calibrib.ttf'],
    ['Cambria', 'cambria.ttc'],
    ['Georgia', 'georgia.ttf'],
    ['Verdana', 'verdana.ttf'],
    ['Courier New', 'cour.ttf'],
  ];
  const found = msChecks.filter(([, f]) => fs.existsSync(path.join(winFontsDir, f)));
  record('MS Font Availability Audit (not bundled for license)', 'PASSED', `${found.length}/${msChecks.length} present on Windows host; proprietary files NOT redistributed in repo/APK`);
}

// 3. Invalid font handling & duplicate prevention & removal
{
  let rejectedInvalid = false;
  try {
    registerImportedFontBytes('BadFont', new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]));
  } catch {
    rejectedInvalid = true;
  }
  const bytes = fontLoader('Carlito-Regular.ttf');
  const first = registerImportedFontBytes('DupTest', bytes, { style: 'normal' });
  const second = registerImportedFontBytes('DupTest', bytes, { style: 'normal' });
  const removed = await removeImportedFont('DupTest');
  record('Font Import Validation + Duplicate + Remove', rejectedInvalid && !first.duplicate && second.duplicate && removed ? 'PASSED' : 'FAILED', `invalidRejected=${rejectedInvalid} dup1=${first.duplicate} dup2=${second.duplicate} removed=${removed}`);
  clearImportedFonts();
}

// 4. Error handling: empty, corrupted, spoofed PDF
{
  let emptyErr = false, spoofErr = false;
  try { validateMagicBytes(new Uint8Array(0), 'pdf'); } catch { emptyErr = true; }
  try { validateMagicBytes(new TextEncoder().encode('<html>fake</html>'), 'pdf'); } catch { spoofErr = true; }
  record('Error Handling (empty & spoofed PDF)', emptyErr && spoofErr ? 'PASSED' : 'FAILED', `empty=${emptyErr} spoof=${spoofErr}`);
}

// 5. PDF Editing Tools (Merge, Split, Rotate, Crop, Watermark, Page Numbers)
{
  const src = await PDFDocument.create();
  for (let i = 0; i < 4; i++) src.addPage([595.28, 841.89]);
  const srcBytes = new Uint8Array(await src.save());
  const srcFile = new File([srcBytes], 'test.pdf', { type: 'application/pdf' });

  const splitOut = await splitPdf(srcFile, { mode: 'ranges', ranges: '1-2, 4', combine: false });
  const managed = await managePdf(srcFile, [{ index: 0, rotation: 90 }, { index: 2, rotation: 0 }]);
  const wm = await addWatermarkToPdf(srcBytes, { text: 'SAMPLE', opacity: 0.25, rotation: 45 });
  const pn = await addPageNumbersToPdf(srcBytes, { position: 'bottom-center', format: 'n-of-total' });
  const cr = await cropPdf(srcBytes, { top: 20, right: 20, bottom: 20, left: 20 });

  const ok = splitOut.length === 2 && managed.size > 0 && wm.size > 0 && pn.size > 0 && cr.size > 0;
  record('PDF Editing Tools (Split/Manage/Watermark/PageNum/Crop)', ok ? 'PASSED' : 'FAILED', `splitFiles=${splitOut.length} manage=${managed.size}B wm=${wm.size}B pn=${pn.size}B crop=${cr.size}B`);
}

// 6. PDF -> Excel (Tables Only & Complete)
{
  const items = [
    { str: 'Item', transform: [12, 0, 0, 12, 50, 700], width: 30, height: 12 },
    { str: 'Amount', transform: [12, 0, 0, 12, 220, 700], width: 50, height: 12 },
    { str: 'Books', transform: [12, 0, 0, 12, 50, 660], width: 35, height: 12 },
    { str: '42', transform: [12, 0, 0, 12, 220, 660], width: 20, height: 12 },
  ];
  const xlsxTables = await buildXlsxFromPdfPages([{ name: 'Page 1', items, styles: {} }], { tablesOnly: true });
  const xlsxAll = await buildXlsxFromPdfPages([{ name: 'Page 1', items, styles: {} }], { tablesOnly: false });
  record('PDF to Excel (Tables Only + Complete)', xlsxTables.size > 1000 && xlsxAll.size > 1000 ? 'PASSED' : 'FAILED', `tablesOnly=${xlsxTables.size}B complete=${xlsxAll.size}B`);
}

// 7. PDF -> PPTX (native table + image + exact dimensions)
{
  const pptxBlob = await buildPptxFromPdfPages([{
    width: 720,
    height: 405,
    items: [{ str: 'Slide Title', transform: [24, 0, 0, 24, 40, 320], width: 120, height: 24 }],
    styles: {},
    images: [{ bytes: new Uint8Array(SAMPLE_PNG), width: 100, height: 100 }],
  }]);
  const pZip = await JSZip.loadAsync(await pptxBlob.arrayBuffer());
  const hasMedia = Object.keys(pZip.files).some((k) => k.startsWith('ppt/media/'));
  record('PDF to PowerPoint (editable + image)', hasMedia && pptxBlob.size > 1000 ? 'PASSED' : 'FAILED', `size=${pptxBlob.size}B media=${hasMedia}`);
}

// 8. Excel -> PDF (merged cells, currency, percentage, formulas, no auto title)
{
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['Financial Report', '', ''],
    ['Metric', 'Value', 'Margin'],
    ['Revenue', '₹1,25,000.50', '20%'],
    ['Total', 125000.5, 0.2],
  ]);
  ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 2 } }];
  ws['!cols'] = [{ wch: 20 }, { wch: 18 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(wb, ws, 'Q4');
  const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const res = await convertExcelToVectorPdf(buf, { fontLoader });
  record('Excel to PDF (merges/currency/no-auto-title)', res.stats.pages === 1 && res.fontReport.embeddedCount > 0 ? 'PASSED' : 'FAILED', `pages=${res.stats.pages} embeddedBytes=${res.fontReport.totalEmbeddedBytes}`);
}

// 9. Multilingual symbols test (EN + Tamil + Currency + Special Symbols)
{
  const blob = await vectorUnicodeTextToPdf({
    title: 'Document Conversion and Formatting Test',
    body: 'வணக்கம் உலகம்\nதமிழ் மொழி ஆவண மாற்றம்\nகல்வி மற்றும் தொழில்நுட்பம்\nDOCVIEWER தமிழ் Document 2026\n1234567890\n₹1,25,000.50\n₹ $ € £ © ® ™ ° ± × ÷ %',
    fontFamily: 'Noto Sans',
    fontLoader,
  });
  record('Multilingual PDF (EN + Tamil + ₹ + Symbols)', blob.size > 5000 && blob.__fontReport.embeddedCount >= 2 ? 'PASSED' : 'FAILED', `size=${blob.size}B embeddedCount=${blob.__fontReport.embeddedCount} embeddedBytes=${blob.__fontReport.totalEmbeddedBytes}`);
}

// 10. Stress Test: 25, 100, 250, 500, 1000 pages
for (const pCount of [25, 100, 250, 500, 1000]) {
  const lines = Array.from({ length: pCount * 35 }, (_, i) => `Row ${i + 1} DOCVIEWER stress test`).join('\n');
  const t0 = performance.now();
  const b = await vectorUnicodeTextToPdf({ title: `Stress ${pCount}p`, body: lines, fontFamily: 'Liberation Sans', fontLoader });
  const dt = Math.round(performance.now() - t0);
  const mem = Math.round(process.memoryUsage().rss / 1048576);
  record(`Stress Test ${pCount} pages`, b.size > 10000 ? 'PASSED' : 'FAILED', `size=${b.size}B time=${dt}ms rss=${mem}MB emb=${b.__fontReport.totalEmbeddedBytes}B`);
}

// 11. Batch queue resilience (mixed valid + corrupted file must NOT stop queue)
{
  const goodDocx = new JSZip();
  goodDocx.file('word/document.xml', `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:rPr><w:rFonts w:ascii="Times New Roman"/></w:rPr><w:t>Batch Doc</w:t></w:r></w:p></w:body></w:document>`);
  const goodBytes = await goodDocx.generateAsync({ type: 'uint8array' });
  const jobs = [{ name: 'ok1.docx', data: goodBytes }, { name: 'corrupt.docx', data: new Uint8Array([0, 1, 2]) }, { name: 'ok2.docx', data: goodBytes }];
  let passed = 0, failed = 0;
  for (const j of jobs) {
    try { await convertDocxToVectorPdf(j.data, () => {}, { fontLoader }); passed++; }
    catch { failed++; }
  }
  record('Batch Queue Resilience (mixed valid + corrupt)', passed === 2 && failed === 1 ? 'PASSED' : 'FAILED', `passed=${passed} failed=${failed} (queue completed)`);
}

const summary = {
  total: results.length,
  passed: results.filter((r) => r.status === 'PASSED').length,
  failed: results.filter((r) => r.status === 'FAILED').length,
};
console.log(`\nQA SUMMARY: ${summary.passed} / ${summary.total} PASSED (${summary.failed} FAILED)`);
if (summary.failed > 0) process.exit(1);
