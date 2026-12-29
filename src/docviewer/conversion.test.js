import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import {
  normalizeFontName,
  detectScripts,
  hasComplexScript,
  hasNonLatin1,
  getRecommendedFallback,
  formatFontStack,
} from './fontEngine.js';
import {
  parseRanges,
  splitPdf,
  managePdf,
  validRename,
  safeOutputName,
  validateMagicBytes,
} from './pdfOperations.js';
import { planDocPages } from './docPagination.js';

async function makeSamplePdf(pageCount = 4, size = [595.28, 841.89]) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i++) {
    const page = doc.addPage(size);
    page.drawText(`Page ${i + 1}`, { x: 72, y: size[1] - 72, size: 16 });
  }
  const bytes = await doc.save();
  return new File([bytes], 'sample.pdf', { type: 'application/pdf' });
}

test('fontEngine strips PDF subset prefixes and style suffixes', () => {
  assert.equal(normalizeFontName('ABCDEF+Calibri-BoldItalic'), 'Calibri');
  assert.equal(normalizeFontName('"Times New Roman"'), 'Times New Roman');
  assert.equal(normalizeFontName('NotoSansTamil-Regular'), 'NotoSansTamil');
});

test('fontEngine detects Tamil, Hindi, Malayalam, Telugu, Kannada and Arabic scripts', () => {
  const tamil = detectScripts('வணக்கம் DOCVIEWER');
  assert.equal(tamil[0]?.id, 'tamil');
  assert.equal(hasComplexScript('வணக்கம்'), true);
  assert.equal(hasNonLatin1('வணக்கம்'), true);

  assert.equal(detectScripts('नमस्ते')[0]?.id, 'devanagari');
  assert.equal(detectScripts('നമസ്കാരം')[0]?.id, 'malayalam');
  assert.equal(detectScripts('నమస్కారం')[0]?.id, 'telugu');
  assert.equal(detectScripts('ನಮಸ್ಕಾರ')[0]?.id, 'kannada');
  assert.equal(detectScripts('مرحبا')[0]?.id, 'arabic');

  assert.equal(hasComplexScript('Hello World 123'), false);
  assert.equal(hasNonLatin1('Hello World 123'), false);
});

test('fontEngine fallback stack never substitutes with Manrope UI font', () => {
  const stack = formatFontStack('Calibri', detectScripts('வணக்கம்'));
  assert.ok(!/manrope/i.test(stack));
  assert.ok(/Calibri/i.test(stack));
  assert.ok(/Noto Sans Tamil/i.test(stack));
  assert.ok(getRecommendedFallback('Times New Roman').includes('Times New Roman'));
});

test('validateMagicBytes catches zero-byte and spoofed files', () => {
  assert.throws(() => validateMagicBytes(new Uint8Array([]), 'pdf'), /empty/i);
  assert.throws(() => validateMagicBytes(new TextEncoder().encode('hello world'), 'pdf'), /not a valid PDF/i);
  assert.equal(validateMagicBytes(new TextEncoder().encode('%PDF-1.7\n'), 'pdf'), true);
  assert.equal(validateMagicBytes(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), 'docx'), true);
  assert.throws(() => validateMagicBytes(new Uint8Array([0x00, 0x01, 0x02, 0x03]), 'docx'), /Office Open XML/i);
});

test('parseRanges validates boundaries and ascending order', () => {
  assert.deepEqual(parseRanges('1-2, 4', 5), [[0, 1], [3]]);
  assert.throws(() => parseRanges('0-2', 5));
  assert.throws(() => parseRanges('4-2', 5));
  assert.throws(() => parseRanges('1-6', 5));
  assert.throws(() => parseRanges('', 5));
});

test('splitPdf supports ranges, each, fixed, odd, and even modes', async () => {
  const pdf = await makeSamplePdf(5);

  const odd = await splitPdf(pdf, { mode: 'odd' });
  assert.equal(odd.length, 1);
  const oddDoc = await PDFDocument.load(await odd[0].blob.arrayBuffer());
  assert.equal(oddDoc.getPageCount(), 3); // pages 1, 3, 5

  const even = await splitPdf(pdf, { mode: 'even' });
  assert.equal(even.length, 1);
  const evenDoc = await PDFDocument.load(await even[0].blob.arrayBuffer());
  assert.equal(evenDoc.getPageCount(), 2); // pages 2, 4

  const each = await splitPdf(pdf, { mode: 'each' });
  assert.equal(each.length, 5);

  const fixed = await splitPdf(pdf, { mode: 'fixed', every: 2 });
  assert.equal(fixed.length, 3);

  const onePage = await makeSamplePdf(1);
  await assert.rejects(() => splitPdf(onePage, { mode: 'even' }), /no even pages/i);
});

test('managePdf preserves dimensions, handles blank insert, rotation and duplication', async () => {
  const pdf = await makeSamplePdf(2, [612, 792]);
  const outBlob = await managePdf(pdf, [
    { index: 0, rotation: 0 },
    { index: 0, rotation: 90 }, // duplicated + rotated
    { insert: 'blank', rotation: 0 },
    { index: 1, rotation: 0 },
  ]);
  const outDoc = await PDFDocument.load(await outBlob.arrayBuffer());
  assert.equal(outDoc.getPageCount(), 4);
  assert.equal(Math.round(outDoc.getPage(0).getSize().width), 612);
  assert.equal(Math.round(outDoc.getPage(0).getSize().height), 792);
  assert.equal(outDoc.getPage(1).getRotation().angle, 90);
});

test('validRename and safeOutputName sanitize filenames', () => {
  assert.equal(validRename('Report Final', 'old.pdf'), 'Report Final.pdf');
  assert.equal(validRename('Report.pdf', 'old.pdf'), 'Report.pdf');
  assert.throws(() => validRename('bad/name', 'old.pdf'));
  assert.equal(safeOutputName('My:Doc*Name.docx', '_converted', 'pdf'), 'My_Doc_Name_converted.pdf');
});

test('planDocPages splits between blocks without clipping', () => {
  const pages = planDocPages({ height: 2200, pageHeight: 1000, blockTops: [200, 500, 920, 1400, 1950], inset: 40 });
  assert.ok(pages.length >= 2);
  assert.equal(pages[0].start, 0);
  assert.equal(pages[0].end, 920);
  assert.equal(pages[1].top, 40);
  assert.equal(pages[pages.length - 1].end, 2200);
});

test('pdfToDocx reconstructs headings, mixed styles, lists and real editable tables into valid DOCX', async () => {
  const { analyzePdfPage, buildStructuredDocxChildren } = await import('./pdfToDocx.js');
  const docxLib = await import('docx');
  const JSZip = (await import('jszip')).default;

  const items = [
    // Centered H1 Heading
    { str: 'Project Report', transform: [20, 0, 0, 20, 230, 760], width: 135, fontName: 'F1' },
    // Mixed bold + normal text on one line
    { str: 'Author: ', transform: [11, 0, 0, 11, 72, 720], width: 42, fontName: 'F1' },
    { str: 'Harish S', transform: [11, 0, 0, 11, 114, 720], width: 44, fontName: 'F2' },
    // Bullet list
    { str: '• Preserves formatting', transform: [11, 0, 0, 11, 72, 690], width: 120, fontName: 'F2' },
    // 2-row table
    { str: 'Item', transform: [11, 0, 0, 11, 72, 640], width: 30, fontName: 'F1' },
    { str: 'Price', transform: [11, 0, 0, 11, 260, 640], width: 32, fontName: 'F1' },
    { str: 'License', transform: [11, 0, 0, 11, 72, 620], width: 40, fontName: 'F2' },
    { str: 'Free', transform: [11, 0, 0, 11, 260, 620], width: 26, fontName: 'F2' },
  ];
  const styles = {
    F1: { fontFamily: 'Calibri-Bold' },
    F2: { fontFamily: 'Calibri' },
  };

  const analysis = analyzePdfPage(items, styles, 595.28, 841.89);
  assert.equal(analysis.blocks[0]?.type, 'heading');
  assert.equal(analysis.blocks[0]?.level, 1);
  assert.equal(analysis.blocks[0]?.align, 'center');

  // Mixed bold + normal preserved on the Author line!
  assert.equal(analysis.blocks[1]?.type, 'paragraph');
  assert.equal(analysis.blocks[1]?.runs[0]?.bold, true);
  assert.equal(analysis.blocks[1]?.runs[1]?.bold, false);

  assert.equal(analysis.blocks[2]?.type, 'list');
  assert.equal(analysis.blocks[3]?.type, 'table');
  assert.equal(analysis.blocks[3]?.rows.length, 2);

  // Build real DOCX zip and inspect word/document.xml
  const children = buildStructuredDocxChildren(analysis, docxLib, 9000);
  const doc = new docxLib.Document({
    sections: [{ properties: { page: { margin: analysis.margins } }, children }],
  });
  const buf = await docxLib.Packer.toBuffer(doc);
  const zip = await JSZip.loadAsync(buf);
  const xml = await zip.file('word/document.xml')?.async('string');
  assert.ok(xml, 'word/document.xml must exist');
  assert.ok(xml.includes('Project Report'));
  assert.ok(xml.includes('Author:'));
  assert.ok(xml.includes('Harish S'));
  assert.ok(xml.includes('<w:tbl>'), 'Table must be emitted as a real Word <w:tbl>');
  assert.ok(!xml.includes('<w:framePr'), 'Flowing editable mode must not wrap paragraphs in overlapping frames');
});

test('classifyPdfPage distinguishes digital, scanned, and mixed pages', async () => {
  const { classifyPdfPage } = await import('./pdfToDocx.js');
  assert.equal(classifyPdfPage([], 1), 'scanned');
  assert.equal(classifyPdfPage([{ str: 'Short caption' }], 1), 'mixed');
  assert.equal(classifyPdfPage([{ str: 'A'.repeat(200) }], 0), 'digital');
});

test('detectHeadersFooters detects repeated top/bottom lines and strips duplicates from body', async () => {
  const { extractTokens, detectHeadersFooters, analyzePdfPage } = await import('./pdfToDocx.js');
  const mkPage = (pageNum) => [
    { str: 'Acme Quarterly Report', transform: [9, 0, 0, 9, 220, 800], width: 120, fontName: 'F1' },
    { str: `Unique content for page ${pageNum}`, transform: [11, 0, 0, 11, 72, 500], width: 180, fontName: 'F1' },
    { str: `Page ${pageNum} of 3`, transform: [9, 0, 0, 9, 260, 40], width: 60, fontName: 'F1' },
  ];
  const pages = [1, 2, 3].map((n) => ({ tokens: extractTokens(mkPage(n), {}), height: 841.89 }));
  const hf = detectHeadersFooters(pages);
  assert.equal(hf.headerSample, 'Acme Quarterly Report');
  assert.equal(hf.footerSample, 'Page 1 of 3');

  const bodyOnly = analyzePdfPage(mkPage(2), {}, 595.28, 841.89, hf);
  assert.equal(bodyOnly.blocks.length, 1);
  assert.equal(bodyOnly.blocks[0].runs[0].text, 'Unique content for page 2');
});

test('validateGeneratedDocx passes valid editable DOCX and rejects image-only DOCX for digital PDFs', async () => {
  const { validateGeneratedDocx } = await import('./pdfToDocx.js');
  const docxLib = await import('docx');

  // Valid editable DOCX
  const goodDoc = new docxLib.Document({
    sections: [{
      properties: { page: { size: { width: 612 * 20, height: 792 * 20 } } },
      children: [new docxLib.Paragraph({ children: [new docxLib.TextRun({ text: 'Editable Times Text', font: 'Times New Roman', size: 24, bold: true })] })],
    }],
  });
  const goodBuf = await docxLib.Packer.toBuffer(goodDoc);
  const goodRes = await validateGeneratedDocx(goodBuf, { expectText: true });
  assert.equal(goodRes.valid, true);
  assert.ok(goodRes.stats.paragraphs >= 1);
  assert.ok(goodRes.stats.textNodes >= 1);
  assert.ok(goodRes.stats.sizeRefs >= 1);

  // Image-only / empty-text DOCX must fail when expectText is true
  const emptyDoc = new docxLib.Document({
    sections: [{ children: [new docxLib.Paragraph({ children: [] })] }],
  });
  const emptyBuf = await docxLib.Packer.toBuffer(emptyDoc);
  const badRes = await validateGeneratedDocx(emptyBuf, { expectText: true });
  assert.equal(badRes.valid, false);
  assert.ok(badRes.errors.length >= 1);
});

test('wordLayout exact Open XML unit conversions (twips -> pt / CSS px)', async () => {
  const { twipsToPt, twipsToPx } = await import('./wordLayout.js');
  // 1 inch = 1440 twips = 72 PDF points = 96 CSS px
  assert.equal(twipsToPt(1440), 72);
  assert.equal(twipsToPx(1440), 96);
  // A4 width = 11906 twips (~595.3pt / ~793.7px)
  assert.ok(Math.abs(twipsToPt(11906) - 595.3) < 0.01);
  assert.ok(Math.abs(twipsToPx(11906) - 793.733) < 0.01);
});

test('pdfEnhancements adds watermark, page numbers, and crops margins losslessly', async () => {
  const { addWatermarkToPdf, addPageNumbersToPdf, cropPdf } = await import('./pdfEnhancements.js');
  const sample = await makeSamplePdf(2, [595.28, 841.89]);

  const watermarked = await addWatermarkToPdf(sample, { text: 'DRAFT', fontSize: 42, opacity: 0.2, rotation: 45 });
  const wmDoc = await PDFDocument.load(await watermarked.arrayBuffer());
  assert.equal(wmDoc.getPageCount(), 2);

  const numbered = await addPageNumbersToPdf(sample, { position: 'bottom-center', format: 'n-of-total' });
  const numDoc = await PDFDocument.load(await numbered.arrayBuffer());
  assert.equal(numDoc.getPageCount(), 2);

  const cropped = await cropPdf(sample, { top: 20, right: 20, bottom: 20, left: 20 });
  const cropDoc = await PDFDocument.load(await cropped.arrayBuffer());
  const box = cropDoc.getPage(0).getCropBox();
  assert.equal(Math.round(box.width), Math.round(595.28 - 40));
  assert.equal(Math.round(box.height), Math.round(841.89 - 40));

  await assert.rejects(() => cropPdf(sample, { left: 400, right: 400 }), /too large/i);
});

test('pdfToExcel preserves leading zeros, parses numbers, and generates genuine XLSX', async () => {
  const { pdfItemsToText, pdfItemsToSheetRows, buildXlsxFromPdfPages } = await import('./pdfToExcel.js');
  const XLSX = await import('xlsx');

  const items = [
    { str: 'ID', transform: [11, 0, 0, 11, 72, 700], width: 20, fontName: 'F1' },
    { str: 'Amount', transform: [11, 0, 0, 11, 180, 700], width: 45, fontName: 'F1' },
    { str: '00421', transform: [11, 0, 0, 11, 72, 680], width: 32, fontName: 'F1' },
    { str: '1,250.50', transform: [11, 0, 0, 11, 180, 680], width: 48, fontName: 'F1' },
  ];

  const text = pdfItemsToText(items, {});
  assert.equal(text, 'ID\tAmount\n00421\t1,250.50');

  const rows = pdfItemsToSheetRows(items, {});
  assert.deepEqual(rows[0], ['ID', 'Amount']);
  assert.equal(rows[1][0], '00421'); // leading zero preserved as string!
  assert.equal(rows[1][1], 1250.5); // clean number!

  const xlsxBlob = await buildXlsxFromPdfPages([{ name: 'Invoice', items, styles: {} }]);
  const wb = XLSX.read(await xlsxBlob.arrayBuffer(), { type: 'array' });
  assert.deepEqual(wb.SheetNames, ['Invoice']);
  const ws = wb.Sheets.Invoice;
  assert.equal(ws.A2.v, '00421');
  assert.equal(ws.B2.v, 1250.5);
});

test('BUG 4 regression: pdfToDocx emits explicit w:rFonts, w:color, and two 2x2 native Word tables', async () => {
  const { analyzePdfPage, buildStructuredDocxChildren, validateGeneratedDocx } = await import('./pdfToDocx.js');
  const docxLib = await import('docx');
  const JSZip = (await import('jszip')).default;

  const mkPageItems = (pageLabel) => [
    // Blue bold 20pt heading
    { str: `${pageLabel} Heading`, transform: [20, 0, 0, 20, 200, 760], width: 180, fontName: 'F1', color: [25, 118, 210] },
    // Left-aligned text
    { str: 'Left aligned body text', transform: [12, 0, 0, 12, 72, 710], width: 140, fontName: 'F2' },
    // Right-aligned text
    { str: 'Right aligned', transform: [12, 0, 0, 12, 430, 685], width: 90, fontName: 'F2' },
    // 2x2 table
    { str: 'Item', transform: [11, 0, 0, 11, 72, 630], width: 28, fontName: 'F1' },
    { str: 'Count', transform: [11, 0, 0, 11, 220, 630], width: 34, fontName: 'F1' },
    { str: 'Books', transform: [11, 0, 0, 11, 72, 608], width: 34, fontName: 'F2' },
    { str: '42', transform: [11, 0, 0, 11, 220, 608], width: 16, fontName: 'F2' },
  ];
  const styles = {
    F1: { fontFamily: 'TimesNewRomanPS-BoldMT' },
    F2: { fontFamily: 'TimesNewRomanPSMT' },
  };

  const p1 = analyzePdfPage(mkPageItems('Page 1'), styles, 600, 800);
  const p2 = analyzePdfPage(mkPageItems('Page 2'), styles, 600, 800);
  const doc = new docxLib.Document({
    sections: [
      { properties: { page: { size: { width: 600 * 20, height: 800 * 20 }, margin: p1.margins } }, children: buildStructuredDocxChildren(p1, docxLib, 9000) },
      { properties: { type: docxLib.SectionType.NEXT_PAGE, page: { size: { width: 600 * 20, height: 800 * 20 }, margin: p2.margins } }, children: buildStructuredDocxChildren(p2, docxLib, 9000) },
    ],
  });
  const buf = await docxLib.Packer.toBuffer(doc);
  const validation = await validateGeneratedDocx(buf, { expectText: true });
  assert.equal(validation.valid, true);
  assert.equal(validation.stats.tables, 2, 'Expected two native Word tables');
  assert.ok(validation.stats.fontRefs > 0, 'Expected explicit <w:rFonts> elements');

  const zip = await JSZip.loadAsync(buf);
  const xml = await zip.file('word/document.xml').async('string');
  assert.ok(xml.includes('1976D2'), 'Expected blue heading color (1976D2) in document.xml');
  assert.ok(xml.includes('Item') && xml.includes('Count') && xml.includes('Books') && xml.includes('42'));
  assert.ok(!xml.includes('<w:framePr'), 'Editable Word output must not wrap blocks in positioned frames');
});

test('hasNonWinAnsi detects Tamil/Hindi scripts accurately', async () => {
  const { hasNonWinAnsi, sanitizeWinAnsiDocxText } = await import('./docxToVectorPdf.js');
  assert.equal(hasNonWinAnsi('Times New Roman 20pt Bold Blue Heading'), false);
  assert.equal(hasNonWinAnsi('Item\tCount\nBooks\t42'), false);
  assert.equal(hasNonWinAnsi('வணக்கம் தமிழ்'), true);
  assert.equal(hasNonWinAnsi('नमस्ते'), true);
  assert.equal(sanitizeWinAnsiDocxText('“Hello” — item • step → done ✓™\u00A0ok…'), '"Hello" - item * step -> done vTM ok...');
});

test('REGRESSION: Helvetica/sans-serif stays Helvetica, distinct headings are NOT overwritten, left/right pairs never merge', async () => {
  const { extractTokens, detectHeadersFooters, analyzePdfPage } = await import('./pdfToDocx.js');

  // 1. sans-serif must NOT match /serif/i and become Times New Roman
  const tok = extractTokens(
    [{ str: 'Hello World', transform: [12, 0, 0, 12, 72, 700], width: 64, fontName: 'F1' }],
    { F1: { fontFamily: 'sans-serif' } },
  );
  assert.equal(tok[0].font, 'Helvetica');

  // 2. "DOCVIEWER Test 1" and "DOCVIEWER Test 2" MUST NOT be collapsed into a repeating header
  const p1 = extractTokens([{ str: 'DOCVIEWER Test 1', transform: [20, 0, 0, 20, 72, 780], width: 180, fontName: 'F1' }], {});
  const p2 = extractTokens([{ str: 'DOCVIEWER Test 2', transform: [20, 0, 0, 20, 72, 780], width: 180, fontName: 'F1' }], {});
  const hf = detectHeadersFooters([{ tokens: p1, height: 800 }, { tokens: p2, height: 800 }]);
  assert.equal(hf.headerSample, '');

  // 3. Standalone "Left aligned" and "Right aligned" on the same line must become a splitPair paragraph (right-aligned tab stop), NOT a false table!
  const pairItems = [
    { str: 'Left aligned', transform: [12, 0, 0, 12, 72, 700], width: 70, fontName: 'F1' },
    { str: 'Right aligned', transform: [12, 0, 0, 12, 440, 700], width: 78, fontName: 'F1' },
  ];
  const analysis = analyzePdfPage(pairItems, { F1: { fontFamily: 'Helvetica' } }, 600, 800);
  assert.equal(analysis.blocks[0].type, 'splitPair');
  assert.equal(analysis.blocks[0].leftRuns.map((r) => r.text).join('').trim(), 'Left aligned');
  assert.equal(analysis.blocks[0].rightRuns.map((r) => r.text).join('').trim(), 'Right aligned');
  const docxLib = await import('docx');
  const pairDoc = new docxLib.Document({
    sections: [{ children: (await import('./pdfToDocx.js')).buildStructuredDocxChildren(analysis, docxLib, 9000) }],
  });
  const pairBuf = await docxLib.Packer.toBuffer(pairDoc);
  const pairZip = await (await import('jszip')).default.loadAsync(pairBuf);
  const pairXml = await pairZip.file('word/document.xml').async('string');
  assert.ok(!pairXml.includes('<w:tbl>'), 'Standalone left/right pair must NOT produce a Word table');
  assert.ok(pairXml.includes('<w:tab '), 'Expected right-aligned tab stop in Word XML');
});

test('Preserve Original Layout mode keeps positioned blocks, native tables, fonts and colors independently', async () => {
  const { analyzePdfPage, buildPositionedLayoutDocxChildren, validateGeneratedDocx } = await import('./pdfToDocx.js');
  const docxLib = await import('docx');
  const JSZip = (await import('jszip')).default;

  const items = [
    { str: 'Invoice Header', transform: [20, 0, 0, 20, 200, 760], width: 140, fontName: 'F1', color: [25, 118, 210] },
    { str: 'Item', transform: [11, 0, 0, 11, 72, 650], width: 28, fontName: 'F1' },
    { str: 'Count', transform: [11, 0, 0, 11, 220, 650], width: 34, fontName: 'F1' },
    { str: 'Books', transform: [11, 0, 0, 11, 72, 628], width: 34, fontName: 'F2' },
    { str: '42', transform: [11, 0, 0, 11, 220, 628], width: 16, fontName: 'F2' },
  ];
  const styles = { F1: { fontFamily: 'Helvetica-Bold' }, F2: { fontFamily: 'Helvetica' } };
  const analysis = analyzePdfPage(items, styles, 600, 800);
  const children = buildPositionedLayoutDocxChildren(analysis, docxLib, 9000, 800);
  const doc = new docxLib.Document({ sections: [{ properties: { page: { size: { width: 600 * 20, height: 800 * 20 } } }, children }] });
  const buf = await docxLib.Packer.toBuffer(doc);
  const validation = await validateGeneratedDocx(buf, { expectText: true });
  assert.equal(validation.valid, true);
  assert.equal(validation.stats.tables, 1);
  assert.ok(validation.stats.fontRefs > 0);

  const zip = await JSZip.loadAsync(buf);
  const xml = await zip.file('word/document.xml').async('string');
  assert.ok(xml.includes('<w:framePr'), 'Preserve Layout must position text blocks with framePr');
  assert.ok(xml.includes('<w:tbl>'), 'Preserve Layout must retain native Word tables');
  assert.ok(xml.includes('1976D2'), 'Preserve Layout must retain text colors');
  assert.ok(xml.includes('Helvetica'), 'Preserve Layout must retain Helvetica font family');
});

test('duplicateFinder detects exact byte-identical duplicates via SHA-256', async () => {
  const { findDuplicateFiles } = await import('./duplicateFinder.js');
  const f1 = new File(['hello world'], 'doc1.txt', { type: 'text/plain' });
  const f2 = new File(['hello world'], 'doc1-copy.txt', { type: 'text/plain' });
  const f3 = new File(['different!!'], 'doc2.txt', { type: 'text/plain' });
  const result = await findDuplicateFiles([f1, f2, f3]);
  assert.equal(result.groups.length, 1);
  assert.equal(result.duplicateCount, 1);
  assert.equal(result.reclaimableBytes, f2.size);
  assert.equal(result.groups[0].files.length, 2);
});

test('v1.4.0 excelToPdf generates genuine vector PDF without auto titles or page numbers', async () => {
  const XLSX = await import('xlsx');
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { convertExcelToVectorPdf } = await import('./excelToPdf.js');
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['Item', 'Qty', 'Price'],
    ['Books', 42, '12.50'],
    ['Pens', 100, '1.25'],
  ]);
  ws['!cols'] = [{ wch: 16 }, { wch: 8 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(wb, ws, 'Orders');
  const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });

  const fs = await import('node:fs');
  const path = await import('node:path');
  const nodeFontLoader = (f) => new Uint8Array(fs.readFileSync(path.join(process.cwd(), 'public', 'fonts', f)));
  const result = await convertExcelToVectorPdf(buf, { fontLoader: nodeFontLoader });
  assert.equal(result.stats.sheets, 1);
  assert.equal(result.stats.rows, 3);
  assert.equal(result.stats.cells, 9);
  assert.equal(result.stats.pages, 1);

  const bytes = new Uint8Array(await result.blob.arrayBuffer());
  const parsed = await pdfjs.getDocument({ data: bytes, verbosity: 0 }).promise;
  assert.equal(parsed.numPages, 1);
  const txt = (await (await parsed.getPage(1)).getTextContent()).items.map((i) => i.str).join(' ');
  assert.ok(!txt.includes('Orders'), 'Must NOT automatically inject worksheet title "Orders"');
  assert.ok(!txt.includes('Page 1 of 1'), 'Must NOT automatically inject "Page 1 of 1"');
  assert.ok(txt.includes('Books') && txt.includes('42') && txt.includes('12.50'));
  await parsed.destroy?.();
});

test('v1.4.0 pdfCompare detects exact added, removed, and identical lines', async () => {
  const { compareDocumentTexts } = await import('./pdfCompare.js');
  const diff = compareDocumentTexts(
    ['Title\nLine one\nOld line', 'Same page'],
    ['Title\nLine one\nNew line', 'Same page'],
  );
  assert.equal(diff.pagesA, 2);
  assert.equal(diff.pagesB, 2);
  assert.equal(diff.identicalPages, 1);
  assert.equal(diff.changedPages, 1);
  assert.deepEqual(diff.diffs[0].removed, ['Old line']);
  assert.deepEqual(diff.diffs[0].added, ['New line']);
});

test('v1.5.0 pdfToExcel tablesOnly mode filters out prose lines and isolated left/right pairs', async () => {
  const { pdfItemsToSheetRows } = await import('./pdfToExcel.js');
  const items = [
    { str: 'Standalone report title', transform: [14, 0, 0, 14, 72, 760], width: 160, fontName: 'F1' },
    { str: 'Left Header', transform: [11, 0, 0, 11, 72, 735], width: 65, fontName: 'F1' },
    { str: '2026-12-29', transform: [11, 0, 0, 11, 440, 735], width: 60, fontName: 'F1' },
    { str: 'Item', transform: [11, 0, 0, 11, 72, 690], width: 28, fontName: 'F1' },
    { str: 'Qty', transform: [11, 0, 0, 11, 200, 690], width: 22, fontName: 'F1' },
    { str: 'Books', transform: [11, 0, 0, 11, 72, 670], width: 34, fontName: 'F2' },
    { str: '42', transform: [11, 0, 0, 11, 200, 670], width: 16, fontName: 'F2' },
  ];
  const allRows = pdfItemsToSheetRows(items, {}, { tablesOnly: false });
  const tableRows = pdfItemsToSheetRows(items, {}, { tablesOnly: true });
  assert.equal(allRows.length, 4);
  assert.equal(tableRows.length, 2);
  assert.deepEqual(tableRows[0], ['Item', 'Qty']);
  assert.deepEqual(tableRows[1], ['Books', 42]);
});

test('v1.5.0 pdfToPptx generates valid editable Open XML PPTX with exact dimensions, native tables & images', async () => {
  const { buildPptxFromPdfPages } = await import('./pdfToPptx.js');
  const JSZip = (await import('jszip')).default;
  // Minimal 1x1 PNG bytes
  const tinyPng = new Uint8Array([
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137,
    0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192, 240, 31, 0, 5, 0, 1, 255, 137, 153, 61, 29,
    0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
  ]);
  const pptxBlob = await buildPptxFromPdfPages([{
    width: 720,
    height: 540,
    items: [
      { str: 'DOCVIEWER Slide Title', transform: [24, 0, 0, 24, 60, 480], width: 260, fontName: 'F1', color: [25, 118, 210] },
      { str: 'Editable body text', transform: [14, 0, 0, 14, 60, 420], width: 140, fontName: 'F2' },
      { str: 'Item', transform: [11, 0, 0, 11, 60, 340], width: 28, fontName: 'F1' },
      { str: 'Count', transform: [11, 0, 0, 11, 220, 340], width: 34, fontName: 'F1' },
      { str: 'Books', transform: [11, 0, 0, 11, 60, 318], width: 34, fontName: 'F2' },
      { str: '42', transform: [11, 0, 0, 11, 220, 318], width: 16, fontName: 'F2' },
    ],
    styles: { F1: { fontFamily: 'Helvetica-Bold' }, F2: { fontFamily: 'Helvetica' } },
    images: [{ bytes: tinyPng, width: 100, height: 60 }],
  }]);
  const zip = await JSZip.loadAsync(await pptxBlob.arrayBuffer());
  assert.ok(zip.file('[Content_Types].xml'));
  assert.ok(zip.file('ppt/presentation.xml'));
  assert.ok(zip.file('ppt/slides/slide1.xml'));
  assert.ok(zip.file('ppt/slides/_rels/slide1.xml.rels'));
  assert.ok(zip.file('ppt/media/slide1_img1.png'));
  const presXml = await zip.file('ppt/presentation.xml').async('string');
  assert.ok(presXml.includes(`cx="${720 * 12700}"`), 'Expected exact 720pt width in EMUs');
  assert.ok(presXml.includes(`cy="${540 * 12700}"`), 'Expected exact 540pt height in EMUs');
  const slideXml = await zip.file('ppt/slides/slide1.xml').async('string');
  assert.ok(slideXml.includes('DOCVIEWER Slide Title'));
  assert.ok(slideXml.includes('Editable body text'));
  assert.ok(slideXml.includes('1976D2'), 'Expected heading color in PPTX');
  assert.ok(slideXml.includes('Helvetica'), 'Expected font family in PPTX');
  assert.ok(slideXml.includes('<a:tbl>'), 'Expected native editable PowerPoint table');
  assert.ok(!slideXml.includes('  |  '), 'Tables must NOT be rendered as pipe-separated plain text');
  assert.ok(slideXml.includes('<p:pic>'), 'Expected embedded image picture object in PPTX');
});

test('SPLIT PDF matrix: validates all valid and invalid ranges on a 10-page PDF', () => {
  // Valid inputs
  assert.deepEqual(parseRanges('1', 10), [[0]]);
  assert.deepEqual(parseRanges('1-5', 10), [[0, 1, 2, 3, 4]]);
  assert.deepEqual(parseRanges('2,4,6', 10), [[1], [3], [5]]);
  assert.deepEqual(parseRanges('1-3,5,7-10', 10), [[0, 1, 2], [4], [6, 7, 8, 9]]);
  assert.deepEqual(parseRanges('10', 10), [[9]]);

  // Invalid inputs must ALL throw
  for (const bad of ['0', '-1', '11', '20', '5-2', 'abc', '1--5', '1,99', '']) {
    assert.throws(() => parseRanges(bad, 10), `Expected invalid range "${bad}" to throw`);
  }
});

test('MANDATORY: Create PDF emits genuine searchable Tamil + English vector PDF text (zero images)', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { vectorUnicodeTextToPdf } = await import('./vectorUnicodePdf.js');

  const fontLoader = async (fileName) => {
    const p = path.resolve(process.cwd(), 'public', 'fonts', fileName);
    return new Uint8Array(fs.readFileSync(p));
  };

  // 1. Exact mandatory test document
  const blob = await vectorUnicodeTextToPdf({
    title: 'Test 42',
    body: 'தமிழ் Hello\nWelcome to DOCVIEWER\n1234567890',
    fontSize: 12,
    lineSpacing: 1.5,
    fontLoader,
  });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  assert.ok(bytes.length > 0, 'Generated PDF must be non-empty');

  const parsed = await pdfjs.getDocument({ data: bytes, verbosity: 0 }).promise;
  assert.equal(parsed.numPages, 1);
  const page = await parsed.getPage(1);
  const tc = await page.getTextContent();
  const extracted = tc.items.map((i) => i.str).join(' ');
  assert.ok(extracted.includes('Test 42'), `Missing "Test 42" in: ${extracted}`);
  assert.ok(extracted.includes('தமிழ்'), `Missing "தமிழ்" in: ${extracted}`);
  assert.ok(extracted.includes('Hello'), `Missing "Hello" in: ${extracted}`);
  assert.ok(extracted.includes('Welcome to DOCVIEWER'), `Missing "Welcome to DOCVIEWER" in: ${extracted}`);
  assert.ok(extracted.includes('1234567890'), `Missing "1234567890" in: ${extracted}`);

  // Confirm ZERO raster image XObjects (genuine vector text PDF, NOT a screenshot!)
  const ops = await page.getOperatorList();
  const imageOps = ops.fnArray.filter(
    (fn) => fn === pdfjs.OPS.paintImageXObject || fn === pdfjs.OPS.paintInlineImageXObject,
  );
  assert.equal(imageOps.length, 0, 'Create PDF must NOT embed full-page images');
  await parsed.destroy?.();

  // 2. Multi-page pagination & long mixed Tamil + English paragraphs
  const longPara = 'DOCVIEWER supports offline தமிழ் மற்றும் English document creation with real searchable text. ';
  const multiBody = Array.from({ length: 45 }, (_, i) => `Paragraph ${i + 1}: ${longPara.repeat(3)}`).join('\n\n');
  const multiBlob = await vectorUnicodeTextToPdf({
    title: 'Multi-page தமிழ் Report',
    body: multiBody,
    fontSize: 12,
    pageNumbers: true,
    fontLoader,
  });
  const multiDoc = await pdfjs.getDocument({ data: new Uint8Array(await multiBlob.arrayBuffer()), verbosity: 0 }).promise;
  assert.ok(multiDoc.numPages >= 3, `Expected multi-page pagination (>= 3 pages), got ${multiDoc.numPages}`);
  let allText = '';
  for (let p = 1; p <= multiDoc.numPages; p++) {
    const pt = (await (await multiDoc.getPage(p)).getTextContent()).items.map((i) => i.str).join(' ');
    assert.ok(pt.trim().length > 0, `Page ${p} must not be blank`);
    allText += ' ' + pt;
  }
  assert.ok(allText.includes('Paragraph 1'), 'First paragraph must appear in multi-page PDF');
  assert.ok(allText.includes('Paragraph 45'), 'Last paragraph must appear in multi-page PDF');
  assert.ok(allText.includes('தமிழ் மற்றும்'), 'Tamil phrase must be searchable across multi-page PDF');
  assert.ok(allText.includes(`${multiDoc.numPages} / ${multiDoc.numPages}`), 'Final page number must be rendered');
  await multiDoc.destroy?.();

  // 3. Verify all 5 mandatory scenarios + embedded font & ToUnicode dictionaries
  const extractAll = async (b) => {
    const raw = new Uint8Array(await b.arrayBuffer());
    const latin1 = new TextDecoder('latin1').decode(raw);
    const d = await pdfjs.getDocument({ data: raw, verbosity: 0 }).promise;
    let txt = '';
    let imgs = 0;
    for (let p = 1; p <= d.numPages; p++) {
      const pg = await d.getPage(p);
      txt += ' ' + (await pg.getTextContent()).items.map((i) => i.str).join(' ');
      const op = await pg.getOperatorList();
      imgs += op.fnArray.filter((fn) => fn === pdfjs.OPS.paintImageXObject || fn === pdfjs.OPS.paintInlineImageXObject).length;
    }
    const pages = d.numPages;
    await d.destroy?.();
    return { txt, imgs, pages, hasToUnicode: latin1.includes('/ToUnicode'), hasFontFile2: latin1.includes('/FontFile2') };
  };

  // Test 1: English-only
  const t1 = await extractAll(await vectorUnicodeTextToPdf({ title: 'Test 42', body: 'Welcome to DOCVIEWER\n1234567890', fontLoader }));
  assert.equal(t1.imgs, 0);
  assert.ok(t1.txt.includes('Test 42') && t1.txt.includes('Welcome to DOCVIEWER') && t1.txt.includes('1234567890'));
  assert.ok(t1.hasToUnicode && t1.hasFontFile2, 'Test 1 must embed fonts with ToUnicode CMap');

  // Test 2: Tamil-only
  const t2 = await extractAll(await vectorUnicodeTextToPdf({ title: 'தமிழ்', body: 'வணக்கம் உலகம்', fontLoader }));
  assert.equal(t2.imgs, 0);
  assert.ok(t2.txt.includes('தமிழ்') && t2.txt.includes('வணக்கம் உலகம்'));
  assert.ok(t2.hasToUnicode && t2.hasFontFile2, 'Test 2 must embed Noto Sans Tamil with ToUnicode CMap');

  // Test 3: Mixed Tamil and English exact sample
  const t3 = await extractAll(await vectorUnicodeTextToPdf({
    title: 'Test 42',
    body: 'தமிழ் Hello\nவணக்கம் உலகம்\nWelcome to DOCVIEWER\n1234567890',
    fontLoader,
  }));
  assert.equal(t3.imgs, 0);
  for (const needle of ['Test 42', 'தமிழ்', 'Hello', 'வணக்கம் உலகம்', 'Welcome to DOCVIEWER', '1234567890']) {
    assert.ok(t3.txt.includes(needle), `Test 3 missing "${needle}" in: ${t3.txt}`);
  }

  // Test 4: 100-line multilingual document
  const body100 = Array.from({ length: 100 }, (_, i) => `Line ${i + 1}: தமிழ் வணக்கம் Hello ${i + 1}`).join('\n');
  const t4 = await extractAll(await vectorUnicodeTextToPdf({ title: '100-Line Report', body: body100, pageNumbers: true, fontLoader }));
  assert.equal(t4.imgs, 0);
  assert.ok(t4.pages >= 3, `Test 4 expected >= 3 pages, got ${t4.pages}`);
  assert.ok(t4.txt.includes('Line 1:') && t4.txt.includes('Line 100:') && t4.txt.includes('தமிழ் வணக்கம்'));

  // Test 5: Multilingual with numbers and symbols
  const t5 = await extractAll(await vectorUnicodeTextToPdf({
    title: 'Symbols #1',
    body: '1234567890 · 42% (தமிழ் + English) — $100 @2026!',
    fontLoader,
  }));
  assert.equal(t5.imgs, 0);
  assert.ok(t5.txt.includes('1234567890') && t5.txt.includes('42%') && t5.txt.includes('தமிழ்') && t5.txt.includes('English'));
});

test('v1.6.0 pdfToExcel Tables Only detects 2x2 (tall padding), 5x3, 20x10, Tamil & currency tables', async () => {
  const { pdfItemsToSheetRows, buildXlsxFromPdfPages } = await import('./pdfToExcel.js');

  // 1. Bordered 2x2 table with tall 48pt cell padding + unrelated header/title
  const bordered2x2 = [
    { str: 'Report Title', transform: [16, 0, 0, 16, 72, 780], width: 90, fontName: 'F1' },
    { str: 'Left Header', transform: [11, 0, 0, 11, 72, 745], width: 65, fontName: 'F1' },
    { str: '2026-12-29', transform: [11, 0, 0, 11, 440, 745], width: 60, fontName: 'F1' },
    { str: 'Item', transform: [11, 0, 0, 11, 72, 680], width: 28, fontName: 'F1' },
    { str: 'Count', transform: [11, 0, 0, 11, 220, 680], width: 34, fontName: 'F1' },
    { str: 'Books', transform: [11, 0, 0, 11, 72, 632], width: 34, fontName: 'F2' },
    { str: '42', transform: [11, 0, 0, 11, 220, 632], width: 16, fontName: 'F2' },
  ];
  const r2x2 = pdfItemsToSheetRows(bordered2x2, {}, { tablesOnly: true });
  assert.deepEqual(r2x2, [['Item', 'Count'], ['Books', 42]]);

  // 2. 5x3 table with currency & percentages
  const items5x3 = [];
  const data5x3 = [
    ['Product', 'Amount', 'Tax'],
    ['Books', '₹1,250.50', '12%'],
    ['Pens', '₹120.00', '5%'],
    ['Bag', '₹999.00', '18%'],
    ['Lamp', '₹450.25', '12%'],
  ];
  data5x3.forEach((row, r) => row.forEach((val, c) => {
    items5x3.push({ str: val, transform: [11, 0, 0, 11, 60 + c * 140, 700 - r * 28], width: 60, fontName: 'F1' });
  }));
  const r5x3 = pdfItemsToSheetRows(items5x3, {}, { tablesOnly: true });
  assert.equal(r5x3.length, 5);
  assert.equal(r5x3[1][1], '₹1,250.50');
  assert.equal(r5x3[1][2], '12%');

  // 3. 20x10 table
  const items20x10 = [];
  for (let r = 0; r < 20; r++) {
    for (let c = 0; c < 10; c++) {
      items20x10.push({ str: r === 0 ? `Col${c}` : String(r * 10 + c), transform: [9, 0, 0, 9, 40 + c * 52, 760 - r * 18], width: 22, fontName: 'F1' });
    }
  }
  const r20x10 = pdfItemsToSheetRows(items20x10, {}, { tablesOnly: true });
  assert.equal(r20x10.length, 20);
  assert.equal(r20x10[0].length, 10);
  assert.equal(r20x10[19][9], 199);

  // 4. Tamil 2x2 table
  const tamil2x2 = [
    { str: 'பொருள்', transform: [11, 0, 0, 11, 72, 680], width: 45, fontName: 'F1' },
    { str: 'எண்ணிக்கை', transform: [11, 0, 0, 11, 240, 680], width: 65, fontName: 'F1' },
    { str: 'புத்தகங்கள்', transform: [11, 0, 0, 11, 72, 640], width: 65, fontName: 'F2' },
    { str: '42', transform: [11, 0, 0, 11, 240, 640], width: 16, fontName: 'F2' },
  ];
  const rTa = pdfItemsToSheetRows(tamil2x2, {}, { tablesOnly: true });
  assert.deepEqual(rTa, [['பொருள்', 'எண்ணிக்கை'], ['புத்தகங்கள்', 42]]);

  // 5. Reject empty table extraction honestly (no silent empty XLSX)
  await assert.rejects(
    () => buildXlsxFromPdfPages([{ name: 'Prose', items: [{ str: 'Just a paragraph.', transform: [12, 0, 0, 12, 72, 700], width: 100, fontName: 'F1' }], styles: {} }], { tablesOnly: true }),
    /No tables detected/i,
  );
});

test('fontEngine buildFontCompatibilityReport reports bundled offline and substituted fonts honestly', async () => {
  const { buildFontCompatibilityReport, isFontAvailableLocally } = await import('./fontEngine.js');
  assert.equal(isFontAvailableLocally('Noto Sans Tamil'), true);
  assert.equal(isFontAvailableLocally('Noto Sans'), true);
  const report = buildFontCompatibilityReport({
    fonts: ['Arial', 'Calibri', 'Times New Roman', 'Cambria', 'Aptos', 'Noto Sans Tamil'],
  });
  assert.equal(report.rows.length, 6);
  const tamilRow = report.rows.find((r) => r.original === 'Noto Sans Tamil');
  assert.equal(tamilRow.status, 'available');
  const timesRow = report.rows.find((r) => r.original === 'Times New Roman');
  assert.ok(timesRow.note.length > 0);
  const aptosRow = report.rows.find((r) => r.original === 'Aptos');
  assert.ok(aptosRow.replacement);
});

test('conversionValidator verifies magic bytes, real token recall, and honest warnings', async () => {
  const { validateOutputSignature, computeTextPreservation, buildValidationReport } = await import('./conversionValidator.js');
  const pdfSig = await validateOutputSignature(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]), 'pdf');
  assert.equal(pdfSig.valid, true);
  const badSig = await validateOutputSignature(new Uint8Array([0x00, 0x01, 0x02]), 'pdf');
  assert.equal(badSig.valid, false);
  const emptySig = await validateOutputSignature(new Uint8Array([]), 'docx');
  assert.equal(emptySig.valid, false);

  const recall = computeTextPreservation('Welcome to DOCVIEWER தமிழ் 100%', 'Welcome to DOCVIEWER தமிழ் 100%');
  assert.equal(recall.verified, true);
  assert.equal(recall.tokenRecall, 1);

  const noSrc = computeTextPreservation('', 'anything');
  assert.equal(noSrc.verified, false);
  assert.equal(noSrc.tokenRecall, null);

  const report = buildValidationReport({
    signature: pdfSig,
    expectedPages: 2,
    actualPages: 1,
    sourceText: 'Hello World',
    outputText: 'Hello',
    missingFonts: ['Calibri'],
  });
  assert.equal(report.pageMatch, false);
  assert.ok(report.warnings.some((w) => w.includes('Page count')));
  assert.ok(report.warnings.some((w) => w.includes('Calibri')));
});
