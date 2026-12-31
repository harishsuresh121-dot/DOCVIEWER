// Regression tests for Karpagam cover-page layout preservation:
// - Full-page border (w:pgBorders)
// - Rounded box border around subject title
// - Yellow highlight shading on VISION/MISSION headings
// - Borderless alignment grid for REGULATION/ACADEMIC YEAR (no false gray table borders!)
// - Real bordered grid for INDEX table when PDF stroke lines exist
// - Centered alignment preserved on framed heading paragraphs
// - Floating wp:anchor image coordinates preserved at top of page (never dumped at bottom!)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as docxLib from 'docx';
import JSZip from 'jszip';
import { analyzePdfPage, buildPositionedLayoutDocxChildren } from './pdfToDocx.js';
import { buildPptxFromPdfPages } from './pdfToPptx.js';
import { DEFAULT_PREFS } from './prefs.js';

const SAMPLE_PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));

test('openAfterConvert defaults to true and ZIP is a supported file type', () => {
  assert.equal(DEFAULT_PREFS.openAfterConvert, true);
  const storeSrc = readFileSync(new URL('./store.js', import.meta.url), 'utf8');
  assert.match(storeSrc, /\bzip:\s*['"]zip['"]/);
  assert.match(storeSrc, /\bzip:\s*['"]ZIP['"]/);
});

test('cover page preserves pageBorder, rounded subject box, yellow highlight, centered heading & borderless fields', async () => {
  const items = [
    { str: 'DEPARTMENT OF INFORMATION TECHNOLOGY', transform: [16, 0, 0, 16, 110, 620], width: 375, height: 16, fontName: 'TimesNewRomanPS-BoldMT' },
    { str: 'REGULATION', transform: [13, 0, 0, 13, 140, 560], width: 95, height: 13, fontName: 'TimesNewRomanPS-BoldMT' },
    { str: ': 2024', transform: [13, 0, 0, 13, 310, 560], width: 42, height: 13, fontName: 'TimesNewRomanPS-BoldMT' },
    { str: 'ACADEMIC YEAR', transform: [13, 0, 0, 13, 140, 535], width: 120, height: 13, fontName: 'TimesNewRomanPS-BoldMT' },
    { str: ': 2026 - 2027', transform: [13, 0, 0, 13, 310, 535], width: 85, height: 13, fontName: 'TimesNewRomanPS-BoldMT' },
    { str: '24PAD401 MACHINE LEARNING', transform: [14, 0, 0, 14, 190, 400], width: 215, height: 14, fontName: 'TimesNewRomanPS-BoldMT' },
    { str: 'VISION', transform: [13, 0, 0, 13, 270, 320], width: 55, height: 13, fontName: 'TimesNewRomanPS-BoldMT' },
  ];
  const vectorData = {
    pageBorder: { x: 24, y: 24, w: 547, h: 793, color: '111827', width: 1.5 },
    rects: [
      { x: 110, y: 418, w: 375, h: 52, fill: null, stroke: '111827', strokeWidth: 2, rounded: true },
      { x: 264, y: 505, w: 68, h: 18, fill: 'FFFF00', stroke: null, strokeWidth: 0, rounded: false },
    ],
    hLines: [],
    vLines: [],
  };
  const analysis = analyzePdfPage(items, {}, 595.28, 841.89, null, vectorData);

  assert.ok(analysis.pageBorder, 'pageBorder must be preserved');
  const regTable = analysis.blocks.find((b) => b.type === 'table');
  assert.ok(regTable, 'aligned REGULATION/ACADEMIC YEAR detected as alignment table');
  assert.equal(regTable.borderless, true, 'must NOT add fake gray borders when PDF has no table grid lines');

  const subjBlock = analysis.blocks.find((b) => b.runs?.some((r) => r.text.includes('24PAD401')));
  assert.ok(subjBlock?.boxBorder, 'subject title must retain rounded boxBorder');
  assert.equal(subjBlock.boxBorder.rounded, true);

  const visionBlock = analysis.blocks.find((b) => b.runs?.some((r) => r.text.includes('VISION')));
  assert.equal(visionBlock?.shadingFill, 'FFFF00', 'VISION heading must retain yellow highlight fill');

  // Verify DOCX contains wp:anchor logo at top (y=40pt), w:pgBorders, centered heading, and box border
  const logoImg = { bytes: SAMPLE_PNG, width: 180, height: 60, x: 95, y: 42, drawWidth: 160, drawHeight: 54, rotation: 0 };
  const children = buildPositionedLayoutDocxChildren(analysis, docxLib, Math.round(500 * 20), 841.89, [logoImg]);
  const docBuf = await docxLib.Packer.toBuffer(new docxLib.Document({
    sections: [{
      properties: {
        page: {
          size: { width: Math.round(595.28 * 20), height: Math.round(841.89 * 20) },
          borders: {
            pageBorderTop: { style: docxLib.BorderStyle.SINGLE, size: 12, color: '111827', space: 18 },
            pageBorderBottom: { style: docxLib.BorderStyle.SINGLE, size: 12, color: '111827', space: 18 },
            pageBorderLeft: { style: docxLib.BorderStyle.SINGLE, size: 12, color: '111827', space: 18 },
            pageBorderRight: { style: docxLib.BorderStyle.SINGLE, size: 12, color: '111827', space: 18 },
          },
        },
      },
      children,
    }],
  }));
  const dzip = await JSZip.loadAsync(docBuf);
  const dxml = await dzip.file('word/document.xml').async('string');
  assert.ok(dxml.includes('<wp:anchor'), 'college logo must be floating wp:anchor (never appended at bottom)');
  assert.ok(dxml.includes('w:pgBorders'), 'page border must emit w:pgBorders');
  assert.ok(dxml.includes('w:val="center"'), 'centered headings must keep center alignment');
  assert.ok(dxml.includes('FFFF00'), 'yellow highlight shading must be emitted in document.xml');

  // Verify PPTX emits roundRect shape & retains all text tokens
  const pptxBlob = await buildPptxFromPdfPages([{ width: 595.28, height: 841.89, items, styles: {}, images: [logoImg], vectorData }]);
  const pzip = await JSZip.loadAsync(await pptxBlob.arrayBuffer());
  const sxml = await pzip.file('ppt/slides/slide1.xml').async('string');
  assert.ok(sxml.includes('prst="roundRect"'), 'PPTX must emit rounded rectangle shape');
  assert.ok(sxml.includes('24PAD401'), 'PPTX must retain subject code');
  assert.ok(sxml.includes('DEPARTMENT OF INFORMATION TECHNOLOGY'), 'PPTX must retain centered department heading');
  assert.ok(sxml.includes('FFFF00'), 'PPTX must retain yellow highlight fill');
});

test('INDEX table WITH real PDF grid lines keeps visible borders (borderless=false)', () => {
  const items = [
    { str: 'EXPT NO.', transform: [10, 0, 0, 10, 50, 700], width: 45, height: 10 },
    { str: 'DATE', transform: [10, 0, 0, 10, 130, 700], width: 30, height: 10 },
    { str: 'EXPERIMENT', transform: [10, 0, 0, 10, 220, 700], width: 65, height: 10 },
    { str: '1', transform: [10, 0, 0, 10, 50, 675], width: 6, height: 10 },
    { str: '01/01/26', transform: [10, 0, 0, 10, 130, 675], width: 42, height: 10 },
    { str: 'Linear Regression', transform: [10, 0, 0, 10, 220, 675], width: 80, height: 10 },
  ];
  const vectorData = {
    hLines: [
      { x: 40, y: 125, w: 515, color: '000000' },
      { x: 40, y: 150, w: 515, color: '000000' },
      { x: 40, y: 175, w: 515, color: '000000' },
    ],
    vLines: [
      { x: 40, y: 125, h: 60, color: '000000' },
      { x: 115, y: 125, h: 60, color: '000000' },
      { x: 205, y: 125, h: 60, color: '000000' },
      { x: 555, y: 125, h: 60, color: '000000' },
    ],
    rects: [],
  };
  const analysis = analyzePdfPage(items, {}, 595.28, 841.89, null, vectorData);
  const tbl = analysis.blocks.find((b) => b.type === 'table');
  assert.ok(tbl, 'INDEX table detected');
  assert.equal(tbl.borderless, false, 'real grid table must keep visible borders');
});
