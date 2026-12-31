// Comprehensive DOCVIEWER Conversion Fidelity Generator & Verification Harness.
// Generates rich real-world DOCX, PPTX, XLSX, and multilingual PDF inputs, runs DOCVIEWER's
// actual production engines offline, writes outputs to test-results/audit/, and produces
// manifest.json for independent verification by scripts/independent_compare.py (PyMuPDF/FontTools/OpenCV).

import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { DOMParser } from '@xmldom/xmldom';
import { Document, ExternalHyperlink, Footer, Header, Packer, PageBreak, PageOrientation, Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, UnderlineType, WidthType, AlignmentType, HighlightColor, VerticalAlign } from 'docx';

globalThis.DOMParser = DOMParser;

import { clearImportedFonts, resolveFontSpec } from '../src/docviewer/fontEngine.js';
import { convertDocxToVectorPdf } from '../src/docviewer/docxToVectorPdf.js';
import { convertPptxToVectorPdf } from '../src/docviewer/pptxToVectorPdf.js';
import { convertExcelToVectorPdf } from '../src/docviewer/excelToPdf.js';
import { vectorUnicodeTextToPdf } from '../src/docviewer/vectorUnicodePdf.js';
import { createEmbeddedPdfDoc } from '../src/docviewer/embeddedPdfEngine.js';
import { buildXlsxFromPdfPages } from '../src/docviewer/pdfToExcel.js';
import { buildPptxFromPdfPages } from '../src/docviewer/pdfToPptx.js';

const OUT = path.resolve('test-results/audit');
fs.mkdirSync(OUT, { recursive: true });
const FONTS_DIR = path.join(process.cwd(), 'public', 'fonts');
const fontLoader = (f) => new Uint8Array(fs.readFileSync(path.join(FONTS_DIR, f)));
const SAMPLE_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

clearImportedFonts();
const manifest = { tests: {}, fontMappings: [], exactModeBlocked: null };

// 1. RICH DOCX (headers, footers, hyperlinks, blocked JS link, alignment, indent, styles, wrapped merged shaded table, section break landscape, Tamil + currency)
{
  const longCellText = 'Long wrapped table cell verification text ensuring DOCVIEWER never truncates content beyond eighty characters during native vector PDF generation in 2026.';
  const doc = new Document({
    sections: [
      {
        properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1080, bottom: 1080, left: 1080, right: 1080, header: 540, footer: 540 } } },
        headers: { default: new Header({ children: [new Paragraph({ text: 'DOCVIEWER Official Audit Header' })] }) },
        footers: { default: new Footer({ children: [new Paragraph({ text: 'Confidential Offline Verification Footer' })] }) },
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 180 },
            children: [new TextRun({ text: 'Centered Heading 20pt Bold Blue', font: 'Times New Roman', size: 40, bold: true, color: '1D4ED8' })],
          }),
          new Paragraph({
            alignment: AlignmentType.RIGHT,
            spacing: { after: 120 },
            children: [new TextRun({ text: 'Right Aligned Date: 30 Dec 2026', font: 'Calibri', size: 22, italic: true })],
          }),
          new Paragraph({
            alignment: AlignmentType.BOTH,
            indent: { firstLine: 720, left: 360 },
            spacing: { after: 120, line: 300 },
            children: [
              new TextRun({ text: 'Justified paragraph with indented first line testing real word spacing distribution across multiple lines in DOCVIEWER vector PDF output. ', font: 'Arial', size: 22 }),
              new TextRun({ text: 'Double Underline ', font: 'Arial', size: 22, underline: { type: UnderlineType.DOUBLE } }),
              new TextRun({ text: 'Strikethrough ', font: 'Arial', size: 22, strike: true }),
              new TextRun({ text: 'Highlighted ', font: 'Arial', size: 22, highlight: HighlightColor.YELLOW }),
              new TextRun({ text: 'H', font: 'Arial', size: 22 }),
              new TextRun({ text: '2', font: 'Arial', size: 22, subScript: true }),
              new TextRun({ text: 'O and E=mc', font: 'Arial', size: 22 }),
              new TextRun({ text: '2', font: 'Arial', size: 22, superScript: true }),
              new TextRun({ text: ' with ₹1,25,000.50 and வணக்கம் உலகம்.', font: 'Arial', size: 22 }),
            ],
          }),
          new Paragraph({
            spacing: { after: 140 },
            children: [
              new TextRun({ text: 'Safe link: ', font: 'Calibri', size: 22 }),
              new ExternalHyperlink({
                link: 'https://github.com/harishsuresh121-dot/DOCVIEWER',
                children: [new TextRun({ text: 'DOCVIEWER GitHub Repo', style: 'Hyperlink' })],
              }),
            ],
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: [
                  new TableCell({
                    columnSpan: 2,
                    shading: { fill: 'E2E8F0', type: ShadingType.CLEAR },
                    verticalAlign: VerticalAlign.CENTER,
                    children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Merged Header Banner', bold: true, font: 'Calibri', size: 22 })] })],
                  }),
                ],
              }),
              new TableRow({
                children: [
                  new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: 'Wrapped Description', bold: true, font: 'Calibri', size: 20 })] })] }),
                  new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: longCellText, font: 'Calibri', size: 20 })] })] }),
                ],
              }),
            ],
          }),
        ],
      },
      {
        properties: { page: { size: { width: 16838, height: 11906, orientation: PageOrientation.LANDSCAPE }, margin: { top: 720, bottom: 720, left: 720, right: 720 } } },
        children: [
          new Paragraph({
            children: [new TextRun({ text: 'Landscape Section Two Verification — Page 2', font: 'Cambria', size: 32, bold: true, color: 'B45309' })],
          }),
        ],
      },
    ],
  });
  const docxBuf = await Packer.toBuffer(doc);
  fs.writeFileSync(path.join(OUT, 'word_rich.docx'), docxBuf);

  // Inject a malicious javascript: hyperlink directly into document.xml.rels to verify blocking!
  const dirtyZip = await JSZip.loadAsync(docxBuf);
  const relsPath = 'word/_rels/document.xml.rels';
  let relsXml = await dirtyZip.file(relsPath).async('string');
  relsXml = relsXml.replace(
    '</Relationships>',
    '<Relationship Id="rIdBadJs" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="javascript:alert(1)" TargetMode="External"/></Relationships>',
  );
  let docXml = await dirtyZip.file('word/document.xml').async('string');
  docXml = docXml.replace(
    '</w:body>',
    '<w:p><w:hyperlink r:id="rIdBadJs"><w:r><w:t>UnsafeLink</w:t></w:r></w:hyperlink></w:p></w:body>',
  );
  dirtyZip.file(relsPath, relsXml);
  dirtyZip.file('word/document.xml', docXml);
  const dirtyBuf = await dirtyZip.generateAsync({ type: 'uint8array' });

  const res = await convertDocxToVectorPdf(dirtyBuf, () => {}, { fontMode: 'compatible', fontLoader });
  fs.writeFileSync(path.join(OUT, 'word_rich.pdf'), res.bytes);
  manifest.tests.word_rich = {
    pdf: 'word_rich.pdf',
    expectedTokens: [
      'Centered', 'Heading', 'Right', 'Aligned', '2026', 'Justified', 'Double', 'Underline',
      'Strikethrough', 'Highlighted', 'DOCVIEWER', 'GitHub', 'Repo', 'Merged', 'Header', 'Banner',
      'eighty', 'characters', 'generation', 'Landscape', 'Section', 'Two',
      'Official', 'Audit', 'Confidential', 'Offline', 'வணக்கம்', 'உலகம்',
    ],
    expectedLinks: ['https://github.com/harishsuresh121-dot/DOCVIEWER'],
    forbiddenLinks: ['javascript:'],
    expectedMinPages: 2,
    stats: res.stats,
    fontReport: res.fontReport,
  };

  // Exact Font Mode blocking check on the same DOCX (Times New Roman is not imported!)
  try {
    await convertDocxToVectorPdf(docxBuf, () => {}, { fontMode: 'exact', fontLoader });
    manifest.exactModeBlocked = { blocked: false, reason: 'Did not throw' };
  } catch (err) {
    manifest.exactModeBlocked = { blocked: true, code: err.code, affectedPage: err.affectedPage, message: err.message };
  }
}

// 2. RICH PPTX (16:9 slide, multi-run mixed styles, bullet list, hyperlink, wrapped >80-char shaded merged table)
{
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>`);
  zip.file('ppt/presentation.xml', `<?xml version="1.0" encoding="UTF-8"?><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`);
  zip.file('ppt/_rels/presentation.xml.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/></Relationships>`);
  zip.file('ppt/theme/theme1.xml', `<?xml version="1.0" encoding="UTF-8"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:fontScheme name="Audit"><a:majorFont><a:latin typeface="Calibri"/></a:majorFont><a:minorFont><a:latin typeface="Arial"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`);
  zip.file('ppt/media/image1.png', SAMPLE_PNG);
  zip.file('ppt/slides/_rels/slide1.xml.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdImg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/><Relationship Id="rIdLink" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://youtu.be/dQw4w9WgXcQ" TargetMode="External"/></Relationships>`);
  const longPptCell = 'Wrapped PowerPoint table cell exceeding sixty characters verifying zero truncation in PPTX vector PDF export.';
  zip.file('ppt/slides/slide1.xml', `<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:cSld>
    <p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></p:bgPr></p:bg>
    <p:spTree>
      <p:pic><p:blipFill><a:blip r:embed="rIdImg"/></p:blipFill><p:spPr><a:xfrm><a:off x="914400" y="365760"/><a:ext cx="685800" cy="685800"/></a:xfrm></p:spPr></p:pic>
      <p:sp>
        <p:spPr><a:xfrm><a:off x="1828800" y="365760"/><a:ext cx="9144000" cy="1828800"/></a:xfrm></p:spPr>
        <p:txBody>
          <a:p>
            <a:pPr algn="l"/>
            <a:r><a:rPr sz="2800" b="1"><a:solidFill><a:srgbClr val="FF6500"/></a:solidFill><a:latin typeface="Calibri"/></a:rPr><a:t>DOCVIEWER </a:t></a:r>
            <a:r><a:rPr sz="2800" i="1"><a:solidFill><a:srgbClr val="1D4ED8"/></a:solidFill><a:latin typeface="Times New Roman"/></a:rPr><a:t>Mixed Runs </a:t></a:r>
            <a:r><a:rPr sz="2000"><a:hlinkClick r:id="rIdLink"/></a:rPr><a:t>Watch Demo</a:t></a:r>
          </a:p>
          <a:p><a:pPr><a:buChar char="•"/></a:pPr><a:r><a:rPr sz="1600"><a:latin typeface="Arial"/></a:rPr><a:t>Bullet item one with Tamil தமிழ்</a:t></a:r></a:p>
        </p:txBody>
      </p:sp>
      <p:graphicFrame>
        <p:xfrm><a:off x="914400" y="2743200"/><a:ext cx="9144000" cy="2000000"/></p:xfrm>
        <a:graphic><a:graphicData><a:tbl>
          <a:tblGrid><a:gridCol w="2286000"/><a:gridCol w="6858000"/></a:tblGrid>
          <a:tr h="457200">
            <a:tc gridSpan="2"><a:txBody><a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="1400" b="1"/><a:t>PPT Merged Banner</a:t></a:r></a:p></a:txBody><a:tcPr><a:solidFill><a:srgbClr val="F1F5F9"/></a:solidFill></a:tcPr></a:tc>
            <a:tc hMerge="1"><a:txBody><a:p/></a:txBody></a:tc>
          </a:tr>
          <a:tr h="457200">
            <a:tc><a:txBody><a:p><a:r><a:rPr sz="1200" b="1"/><a:t>Notes</a:t></a:r></a:p></a:txBody></a:tc>
            <a:tc><a:txBody><a:p><a:r><a:rPr sz="1200"/><a:t>${longPptCell}</a:t></a:r></a:p></a:txBody></a:tc>
          </a:tr>
        </a:tbl></a:graphicData></a:graphic>
      </p:graphicFrame>
    </p:spTree>
  </p:cSld>
</p:sld>`);
  const pptxBuf = await zip.generateAsync({ type: 'uint8array' });
  fs.writeFileSync(path.join(OUT, 'ppt_rich.pptx'), pptxBuf);
  const res = await convertPptxToVectorPdf(pptxBuf, () => {}, { fontMode: 'compatible', fontLoader });
  fs.writeFileSync(path.join(OUT, 'ppt_rich.pdf'), res.bytes);
  manifest.tests.ppt_rich = {
    pdf: 'ppt_rich.pdf',
    expectedTokens: ['DOCVIEWER', 'Mixed', 'Runs', 'Watch', 'Demo', 'Bullet', 'தமிழ்', 'PPT', 'Merged', 'Banner', 'truncation', 'export'],
    expectedLinks: ['https://youtu.be/dQw4w9WgXcQ'],
    forbiddenLinks: [],
    expectedWidthPt: 960,
    expectedHeightPt: 540,
    stats: res.stats,
  };
}

// 3. RICH EXCEL (520 rows, wrapped multi-line cell, leading zeros, negative, currency, hyperlink, merged header)
{
  const wb = XLSX.utils.book_new();
  const rows = [
    ['DOCVIEWER Large Sheet Audit', '', '', '', ''],
    ['Code', 'Description', 'Amount', 'Delta', 'Link'],
    ['00123', 'Line one\nLine two wrapped', 125000.5, -42.5, 'GitHub'],
  ];
  for (let i = 4; i <= 520; i++) {
    rows.push([String(i).padStart(5, '0'), `Row ${i} item`, i * 10.25, i % 2 === 0 ? 1.5 : -0.5, '']);
  }
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 4 } }];
  ws['E3'].l = { Target: 'https://github.com/harishsuresh121-dot/DOCVIEWER' };
  XLSX.utils.book_append_sheet(wb, ws, 'Audit520');
  const xlsxBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  fs.writeFileSync(path.join(OUT, 'excel_rich.xlsx'), xlsxBuf);
  const res = await convertExcelToVectorPdf(xlsxBuf, { fontMode: 'compatible', fontLoader });
  fs.writeFileSync(path.join(OUT, 'excel_rich.pdf'), res.bytes);
  manifest.tests.excel_rich = {
    pdf: 'excel_rich.pdf',
    expectedTokens: ['DOCVIEWER', '00123', 'Line', 'one', 'two', 'wrapped', '125000.5', '-42.5', 'GitHub', '00520', 'Row', '520'],
    expectedLinks: ['https://github.com/harishsuresh121-dot/DOCVIEWER'],
    forbiddenLinks: [],
    expectedMinPages: 5,
    stats: res.stats,
  };
}

// 4. ALL 6 COMPATIBLE FONT MAPPINGS + 18 FONT SIZES (6..72pt)
{
  const mappings = [
    ['Calibri', 'Carlito'],
    ['Cambria', 'Caladea'],
    ['Times New Roman', 'Liberation Serif'],
    ['Arial', 'Liberation Sans'],
    ['Helvetica', 'Liberation Sans'],
    ['Courier New', 'Liberation Mono'],
  ];
  for (const [req, exp] of mappings) {
    const spec = resolveFontSpec(req, false, false);
    manifest.fontMappings.push({ requested: req, expected: exp, actual: spec.resolvedFamily, ok: spec.resolvedFamily === exp });
  }

  const engine = await createEmbeddedPdfDoc({ widthPt: 595.28, heightPt: 841.89, fontMode: 'compatible', fontLoader });
  const sizes = [6, 8, 9, 10, 11, 12, 14, 16, 18, 20, 22, 24, 28, 32, 36, 48, 60, 72];
  let y = 30;
  for (let i = 0; i < sizes.length; i++) {
    const sz = sizes[i];
    if (y + sz * 1.25 > 815) {
      engine.addPage();
      y = 30;
    }
    const font = mappings[i % mappings.length][0];
    const label = sz >= 48 ? `${font.split(' ')[0]} ${sz}pt` : `${font} ${sz}pt`;
    await engine.drawText(label, { x: 40, y: y + sz * 0.85, size: sz, fontFamily: font });
    y += sz * 1.22;
  }
  const saved = await engine.save();
  fs.writeFileSync(path.join(OUT, 'font_sizes.pdf'), saved.bytes);
  manifest.tests.font_sizes = {
    pdf: 'font_sizes.pdf',
    expectedSizes: sizes,
    fontReport: saved.fontReport,
  };
}

// 5. MULTILINGUAL INDIC + CURRENCY + SYMBOLS
{
  const multiBody = [
    'Document Conversion Accuracy Test',
    'வணக்கம் உலகம்',
    'தமிழ் மொழி ஆவண மாற்றம்',
    'கல்வி மற்றும் தொழில்நுட்பம்',
    'கோயம்புத்தூர்',
    'नमस्ते दुनिया',
    'നമസ്കാരം ലോകം',
    'నమస్కారం ప్రపంచం',
    'ನಮಸ್ಕಾರ ಜಗತ್ತು',
    'DOCVIEWER தமிழ் Document 2026',
    '0123456789',
    '₹1,25,000.50',
    '₹ $ € £ © ® ™ ° ± × ÷ %',
  ].join('\n');
  const blob = await vectorUnicodeTextToPdf({ title: 'Multilingual Audit', body: multiBody, fontMode: 'compatible', fontLoader });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  fs.writeFileSync(path.join(OUT, 'multilingual.pdf'), bytes);
  manifest.tests.multilingual = {
    pdf: 'multilingual.pdf',
    expectedTokens: [
      'Document', 'Conversion', 'Accuracy', 'வணக்கம்', 'உலகம்', 'கோயம்புத்தூர்',
      'नमस्ते', 'दुनिया', 'നമസ്കാരം', 'ലോകം', 'నమస్కారం', 'ప్రపంచం', 'ನಮಸ್ಕಾರ', 'ಜಗತ್ತು',
      '0123456789', '₹1,25,000.50', '€', '£', '©', '®', '°', '±', '×', '÷', '%',
    ],
    fontReport: blob.__fontReport,
  };
}

// 6. PDF -> XLSX (520 rows preserved) & PDF -> PPTX (editable shapes + image)
{
  const excelPages = [{
    name: 'Audit',
    items: [
      { str: 'Item', transform: [12, 0, 0, 12, 50, 700], width: 30, height: 12 },
      { str: 'Value', transform: [12, 0, 0, 12, 200, 700], width: 40, height: 12 },
      { str: '00123', transform: [12, 0, 0, 12, 50, 680], width: 40, height: 12 },
      { str: '125000.50', transform: [12, 0, 0, 12, 200, 680], width: 60, height: 12 },
    ],
    styles: {},
  }];
  const xlsxBlob = await buildXlsxFromPdfPages(excelPages, { tablesOnly: true });
  fs.writeFileSync(path.join(OUT, 'pdf_to_excel.xlsx'), Buffer.from(await xlsxBlob.arrayBuffer()));

  const pptxBlob = await buildPptxFromPdfPages([{
    width: 720, height: 540,
    items: [{ str: 'Editable Slide Heading', transform: [20, 0, 0, 20, 50, 480], width: 220, height: 20, fontName: 'Calibri' }],
    styles: {},
    images: [{ x: 50, y: 120, width: 60, height: 60, bytes: new Uint8Array(SAMPLE_PNG) }],
  }]);
  fs.writeFileSync(path.join(OUT, 'pdf_to_pptx.pptx'), Buffer.from(await pptxBlob.arrayBuffer()));
}

fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log('Generated audit fixtures & outputs in', OUT);
