import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { DOMParser } from '@xmldom/xmldom';

// Polyfill DOMParser in Node so the EXACT browser DOCX/PPTX converters run unmodified.
globalThis.DOMParser = DOMParser;

import { convertDocxToVectorPdf } from '../src/docviewer/docxToVectorPdf.js';
import { convertPptxToVectorPdf } from '../src/docviewer/pptxToVectorPdf.js';
import { convertExcelToVectorPdf } from '../src/docviewer/excelToPdf.js';
import { vectorUnicodeTextToPdf } from '../src/docviewer/vectorUnicodePdf.js';
import {
  clearImportedFonts,
  inspectFontBinary,
  registerImportedFontBytes,
} from '../src/docviewer/fontEngine.js';

const FONTS_DIR = path.join(process.cwd(), 'public', 'fonts');
const OUT_DIR = path.join(
  'C:\\Users\\HARISH S\\.gemini\\antigravity\\brain\\1126363c-bebf-4c60-8ae9-d285ee26ebee\\scratch',
  'verify_suite',
);
fs.mkdirSync(OUT_DIR, { recursive: true });

const fontLoader = (fileName) => {
  const full = path.join(FONTS_DIR, fileName);
  if (!fs.existsSync(full)) throw new Error(`Missing bundled font: ${full}`);
  return new Uint8Array(fs.readFileSync(full));
};

// Minimal valid 1x1 PNG (red pixel) for image preservation test.
const SAMPLE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

async function makeDocx({ paragraphs = [], table = null, image = false, defaultFont = 'Times New Roman' }) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);
  zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  ${image ? '<Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/img1.png"/>' : ''}
</Relationships>`);
  if (image) zip.file('word/media/img1.png', SAMPLE_PNG);
  zip.file('word/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${defaultFont}" w:hAnsi="${defaultFont}"/><w:sz w:val="24"/></w:rPr></w:rPrDefault></w:docDefaults>
</w:styles>`);

  const pXml = paragraphs.map((p) => {
    const jc = p.align ? `<w:jc w:val="${p.align}"/>` : '';
    const runs = (p.runs || [{ text: p.text, font: p.font || defaultFont, size: p.size || 12, bold: p.bold, italic: p.italic, color: p.color, pageBreak: p.pageBreak }])
      .map((r) => {
        if (r.pageBreak) return '<w:r><w:br w:type="page"/></w:r>';
        return `<w:r><w:rPr><w:rFonts w:ascii="${r.font || defaultFont}" w:hAnsi="${r.font || defaultFont}"/>${r.bold ? '<w:b/>' : ''}${r.italic ? '<w:i/>' : ''}<w:sz w:val="${Math.round((r.size || 12) * 2)}"/>${r.color ? `<w:color w:val="${r.color}"/>` : ''}</w:rPr><w:t xml:space="preserve">${r.text}</w:t></w:r>`;
      }).join('');
    const imgXml = p.image ? `<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="914400" cy="457200"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rIdImg1"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>` : '';
    return `<w:p><w:pPr>${jc}</w:pPr>${runs}${imgXml}</w:p>`;
  }).join('');

  const tblXml = table ? `<w:tbl><w:tblGrid>${table[0].map(() => '<w:gridCol w:w="3000"/>').join('')}</w:tblGrid>${table.map((row) => `<w:tr>${row.map((cell) => `<w:tc><w:p><w:r><w:rPr><w:rFonts w:ascii="${defaultFont}" w:hAnsi="${defaultFont}"/></w:rPr><w:t>${cell}</w:t></w:r></w:p></w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>` : '';

  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${pXml}${tblXml}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body>
</w:document>`);
  return zip.generateAsync({ type: 'uint8array' });
}

async function makePptx({ font = 'Calibri' }) {
  const zip = new JSZip();
  zip.file('ppt/presentation.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldSz cx="9144000" cy="5143500"/></p:presentation>`);
  zip.file('ppt/theme/theme1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:fontScheme name="Office"><a:majorFont><a:latin typeface="${font}"/></a:majorFont><a:minorFont><a:latin typeface="${font}"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`);
  zip.file('ppt/media/img1.png', SAMPLE_PNG);
  zip.file('ppt/slides/_rels/slide1.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/img1.png"/></Relationships>`);
  zip.file('ppt/slides/slide1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:cSld><p:spTree>
    <p:sp><p:spPr><a:xfrm><a:off x="457200" y="457200"/><a:ext cx="8229600" cy="914400"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:rPr sz="2800" b="1"><a:latin typeface="${font}"/><a:solidFill><a:srgbClr val="112233"/></a:solidFill></a:rPr><a:t>Calibri PowerPoint Heading</a:t></a:r></a:p></p:txBody></p:sp>
    <p:pic><p:blipFill><a:blip r:embed="rIdImg1"/></p:blipFill><p:spPr><a:xfrm><a:off x="457200" y="1600000"/><a:ext cx="1270000" cy="1270000"/></a:xfrm></p:spPr></p:pic>
    <p:graphicFrame><p:xfrm><a:off x="457200" y="3100000"/><a:ext cx="5000000" cy="1000000"/></p:xfrm><a:graphic><a:graphicData><a:tbl><a:tblGrid><a:gridCol w="2500000"/><a:gridCol w="2500000"/></a:tblGrid><a:tr h="381000"><a:tc><a:txBody><a:p><a:r><a:rPr sz="1200" b="1"><a:latin typeface="${font}"/></a:rPr><a:t>Item</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:rPr sz="1200" b="1"><a:latin typeface="${font}"/></a:rPr><a:t>Value</a:t></a:r></a:p></a:txBody></a:tc></a:tr><a:tr h="381000"><a:tc><a:txBody><a:p><a:r><a:rPr sz="1200"><a:latin typeface="${font}"/></a:rPr><a:t>Revenue</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:rPr sz="1200"><a:latin typeface="${font}"/></a:rPr><a:t>4200</a:t></a:r></a:p></a:txBody></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>
  </p:spTree></p:cSld>
</p:sld>`);
  return zip.generateAsync({ type: 'uint8array' });
}

async function makeArialXlsx() {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([['Item', 'Qty', 'Price'], ['Books', 42, '12.50'], ['Pens', 100, '1.25']]);
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  const raw = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  // Patch xl/styles.xml so font family is explicitly Arial.
  const zip = await JSZip.loadAsync(raw);
  const styles = await zip.file('xl/styles.xml').async('string');
  zip.file('xl/styles.xml', styles.replace(/<name val="[^"]+"/g, '<name val="Arial"'));
  return zip.generateAsync({ type: 'uint8array' });
}

function patchTtfFsType(ttfBytes, newFsType) {
  const copy = new Uint8Array(ttfBytes);
  const view = new DataView(copy.buffer, copy.byteOffset, copy.byteLength);
  const numTables = view.getUint16(4, false);
  for (let i = 0; i < numTables; i++) {
    const off = 12 + i * 16;
    const tag = String.fromCharCode(copy[off], copy[off + 1], copy[off + 2], copy[off + 3]);
    if (tag === 'OS/2') {
      const tableOffset = view.getUint32(off + 8, false);
      view.setUint16(tableOffset + 8, newFsType, false);
      return copy;
    }
  }
  throw new Error('OS/2 table not found in TTF');
}

const results = [];
const savePdf = (name, bytes) => fs.writeFileSync(path.join(OUT_DIR, name), bytes);

// TEST 01: Times New Roman Regular DOCX
{
  const docx = await makeDocx({ defaultFont: 'Times New Roman', paragraphs: [{ text: 'Times New Roman Regular Document Test 42', font: 'Times New Roman', size: 14 }] });
  const res = await convertDocxToVectorPdf(docx, () => {}, { fontMode: 'compatible', fontLoader });
  savePdf('test01_tnr_regular.pdf', res.bytes);
  results.push({ test: 'TEST 01 - TNR Regular DOCX', file: 'test01_tnr_regular.pdf', report: res.fontReport });
}

// TEST 02: Times New Roman Bold DOCX
{
  const docx = await makeDocx({ defaultFont: 'Times New Roman', paragraphs: [{ text: 'Times New Roman Bold Heading Test', font: 'Times New Roman', size: 18, bold: true, color: '0033AA' }] });
  const res = await convertDocxToVectorPdf(docx, () => {}, { fontMode: 'compatible', fontLoader });
  savePdf('test02_tnr_bold.pdf', res.bytes);
  results.push({ test: 'TEST 02 - TNR Bold DOCX', file: 'test02_tnr_bold.pdf', report: res.fontReport });
}

// TEST 03: Calibri DOCX
{
  const docx = await makeDocx({ defaultFont: 'Calibri', paragraphs: [{ text: 'Calibri Word Document Verification', font: 'Calibri', size: 12 }] });
  const res = await convertDocxToVectorPdf(docx, () => {}, { fontMode: 'compatible', fontLoader });
  savePdf('test03_calibri_docx.pdf', res.bytes);
  results.push({ test: 'TEST 03 - Calibri DOCX', file: 'test03_calibri_docx.pdf', report: res.fontReport });
}

// TEST 04: Calibri PPTX (text + image + native table)
{
  const pptx = await makePptx({ font: 'Calibri' });
  const res = await convertPptxToVectorPdf(pptx, () => {}, { fontMode: 'compatible', fontLoader });
  savePdf('test04_calibri_pptx.pdf', res.bytes);
  results.push({ test: 'TEST 04 - Calibri PPTX', file: 'test04_calibri_pptx.pdf', stats: res.stats, report: res.fontReport });
}

// TEST 05: Arial XLSX
{
  const xlsx = await makeArialXlsx();
  const res = await convertExcelToVectorPdf(xlsx, { fontMode: 'compatible', fontLoader });
  savePdf('test05_arial_xlsx.pdf', res.bytes);
  results.push({ test: 'TEST 05 - Arial XLSX', file: 'test05_arial_xlsx.pdf', stats: res.stats, report: res.fontReport });
}

// TEST 06: Mixed-font DOCX (all 5 families)
{
  const docx = await makeDocx({
    defaultFont: 'Times New Roman',
    paragraphs: [
      { text: 'Times New Roman line', font: 'Times New Roman', size: 12 },
      { text: 'Calibri line', font: 'Calibri', size: 12 },
      { text: 'Arial line', font: 'Arial', size: 12 },
      { text: 'Courier New monospace line', font: 'Courier New', size: 11 },
      { text: 'Cambria serif line', font: 'Cambria', size: 12 },
    ],
  });
  const res = await convertDocxToVectorPdf(docx, () => {}, { fontMode: 'compatible', fontLoader });
  savePdf('test06_mixed_fonts.pdf', res.bytes);
  results.push({ test: 'TEST 06 - Mixed Fonts DOCX', file: 'test06_mixed_fonts.pdf', report: res.fontReport });
}

// TEST 07: Regular, Bold, Italic, Bold-Italic DOCX
{
  const docx = await makeDocx({
    defaultFont: 'Times New Roman',
    paragraphs: [
      { text: 'Regular text sample', font: 'Times New Roman', size: 12 },
      { text: 'Bold text sample', font: 'Times New Roman', size: 12, bold: true },
      { text: 'Italic text sample', font: 'Times New Roman', size: 12, italic: true },
      { text: 'Bold Italic text sample', font: 'Times New Roman', size: 12, bold: true, italic: true },
    ],
  });
  const res = await convertDocxToVectorPdf(docx, () => {}, { fontMode: 'compatible', fontLoader });
  savePdf('test07_styles_rbib.pdf', res.bytes);
  results.push({ test: 'TEST 07 - Bold/Italic/BoldItalic', file: 'test07_styles_rbib.pdf', report: res.fontReport });
}

// TEST 08: Exact Font Mode MUST BLOCK missing proprietary font
{
  const docx = await makeDocx({ defaultFont: 'Calibri', paragraphs: [{ text: 'Exact Mode Block Test', font: 'Calibri', size: 12 }] });
  let blocked = false;
  let errorMsg = '';
  try {
    await convertDocxToVectorPdf(docx, () => {}, { fontMode: 'exact', fontLoader });
  } catch (err) {
    blocked = err?.code === 'MISSING_FONTS';
    errorMsg = err?.message || '';
  }
  results.push({ test: 'TEST 08 - Exact Mode Block', blocked, errorMsg });
}

// TEST 09: User-imported original font in Exact Font Mode MUST PASS
{
  clearImportedFonts();
  const rawFont = fontLoader('Carlito-Regular.ttf');
  registerImportedFontBytes('CustomBrand', rawFont, { style: 'normal', fileName: 'CustomBrand.ttf' });
  const docx = await makeDocx({ defaultFont: 'CustomBrand', paragraphs: [{ text: 'Imported Exact Font Test', font: 'CustomBrand', size: 13 }] });
  const res = await convertDocxToVectorPdf(docx, () => {}, { fontMode: 'exact', fontLoader });
  savePdf('test09_imported_exact.pdf', res.bytes);
  results.push({ test: 'TEST 09 - Imported Exact Font', file: 'test09_imported_exact.pdf', report: res.fontReport });
  clearImportedFonts();
}

// TEST 10: Restricted embedding permission (OS/2 fsType=2) MUST NOT embed restricted font
{
  clearImportedFonts();
  const restrictedBytes = patchTtfFsType(fontLoader('LiberationSans-Regular.ttf'), 0x0002);
  const info = inspectFontBinary(restrictedBytes);
  const reg = registerImportedFontBytes('RestrictedCorp', restrictedBytes, { style: 'normal', fileName: 'RestrictedCorp.ttf' });
  const docx = await makeDocx({ defaultFont: 'RestrictedCorp', paragraphs: [{ text: 'Restricted Embedding Check', font: 'RestrictedCorp', size: 12 }] });
  const resCompat = await convertDocxToVectorPdf(docx, () => {}, { fontMode: 'compatible', fontLoader });
  savePdf('test10_restricted_compat.pdf', resCompat.bytes);
  let exactBlocked = false;
  try {
    await convertDocxToVectorPdf(docx, () => {}, { fontMode: 'exact', fontLoader });
  } catch (e) {
    exactBlocked = e?.code === 'RESTRICTED_FONT';
  }
  results.push({ test: 'TEST 10 - Restricted fsType=2', info, reg, exactBlocked, compatReport: resCompat.fontReport });
  clearImportedFonts();
}

// TEST 11 & 12: Tamil & Mixed English + Tamil + Currency + Symbols
{
  const tamilBlob = await vectorUnicodeTextToPdf({
    title: 'தமிழ் ஆவணம்',
    body: 'தமிழ் மொழி ஆவண மாற்றம்\nவணக்கம் உலகம்',
    fontFamily: 'Noto Sans Tamil',
    fontLoader,
  });
  savePdf('test11_tamil.pdf', new Uint8Array(await tamilBlob.arrayBuffer()));
  results.push({ test: 'TEST 11 - Tamil Only', file: 'test11_tamil.pdf', report: tamilBlob.__fontReport });

  const mixedBlob = await vectorUnicodeTextToPdf({
    title: 'Document Conversion Test',
    body: 'DOCVIEWER தமிழ் Document 2026\nதமிழ் மொழி ஆவண மாற்றம்\nCurrency: ₹1,25,000.50\nSymbols: ₹ $ € £ ° ± × ÷ %',
    fontFamily: 'Noto Sans',
    fontLoader,
  });
  savePdf('test12_mixed_tamil_currency.pdf', new Uint8Array(await mixedBlob.arrayBuffer()));
  results.push({ test: 'TEST 12 - Mixed Tamil & Currency', file: 'test12_mixed_tamil_currency.pdf', report: mixedBlob.__fontReport });
}

// TEST 13: Multi-page DOCX with page break, table, image, alignment
{
  const docx = await makeDocx({
    defaultFont: 'Times New Roman',
    image: true,
    paragraphs: [
      { text: 'Page 1 Heading', font: 'Times New Roman', size: 18, bold: true, color: '0044AA', align: 'center' },
      { text: 'Right aligned text on page 1', font: 'Times New Roman', size: 12, align: 'right' },
      { text: 'Image below:', font: 'Times New Roman', size: 11, image: true },
      { runs: [{ pageBreak: true }] },
      { text: 'Second page 42', font: 'Times New Roman', size: 14 },
    ],
    table: [['Item', 'Count'], ['Books', '42']],
  });
  const res = await convertDocxToVectorPdf(docx, () => {}, { fontMode: 'compatible', fontLoader });
  savePdf('test13_multipage_table_img.pdf', res.bytes);
  results.push({ test: 'TEST 13 - Multi-page + Table + Image', file: 'test13_multipage_table_img.pdf', stats: res.stats, report: res.fontReport });
}

// TEST 14: Maximum Layout Fidelity Mode
{
  const docx = await makeDocx({ defaultFont: 'Calibri', paragraphs: [{ text: 'Layout Fidelity Mode Test', font: 'Calibri', size: 12 }] });
  const res = await convertDocxToVectorPdf(docx, () => {}, { fontMode: 'layout', fontLoader });
  savePdf('test14_layout_mode.pdf', res.bytes);
  results.push({ test: 'TEST 14 - Layout Fidelity Mode', file: 'test14_layout_mode.pdf', report: res.fontReport });
}

// TEST 15, 16, 17: 100 / 250 / 500 line/page stress docs
for (const count of [100, 250, 500]) {
  const lines = Array.from({ length: count }, (_, i) => `PAGE-${String(i + 1).padStart(3, '0')} Document line with Liberation Sans & ₹${i + 1}`).join('\n');
  const t0 = performance.now();
  const blob = await vectorUnicodeTextToPdf({ title: `Stress ${count}`, body: lines, fontFamily: 'Liberation Sans', fontLoader });
  const ms = Math.round(performance.now() - t0);
  savePdf(`test_stress_${count}.pdf`, new Uint8Array(await blob.arrayBuffer()));
  results.push({ test: `TEST STRESS ${count} lines`, file: `test_stress_${count}.pdf`, ms });
}

fs.writeFileSync(path.join(OUT_DIR, 'results.json'), JSON.stringify(results, null, 2));
console.log(`Generated ${results.length} test results in ${OUT_DIR}`);
console.log('TEST 08 blocked:', results.find((r) => r.test.startsWith('TEST 08'))?.blocked);
console.log('TEST 10 exactBlocked:', results.find((r) => r.test.startsWith('TEST 10'))?.exactBlocked, 'fsType:', results.find((r) => r.test.startsWith('TEST 10'))?.info?.fsType);
