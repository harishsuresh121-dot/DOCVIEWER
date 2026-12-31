// Realistic strict layout-preservation & exact-coordinate audit suite.
// Generates multi-page certificate/invoice/10-page DOCX, 16:9 PPTX, and positioned PDF->PPTX / PDF->DOCX outputs
// and saves ground-truth coordinates to test-results/layout-audit/manifest.json for PyMuPDF/OpenXML verification.

import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';
import * as docxLib from 'docx';

globalThis.DOMParser = DOMParser;

import { convertPptxToVectorPdf } from '../src/docviewer/pptxToVectorPdf.js';
import { convertDocxToVectorPdf } from '../src/docviewer/docxToVectorPdf.js';
import { buildPptxFromPdfPages } from '../src/docviewer/pdfToPptx.js';
import { analyzePdfPage, buildPositionedLayoutDocxChildren } from '../src/docviewer/pdfToDocx.js';
import { ptToEmu } from '../src/docviewer/layoutModel.js';

const OUT = path.resolve('test-results/layout-audit');
fs.mkdirSync(OUT, { recursive: true });
const FONTS_DIR = path.join(process.cwd(), 'public', 'fonts');
const fontLoader = (f) => new Uint8Array(fs.readFileSync(path.join(FONTS_DIR, f)));
const SAMPLE_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const manifest = {};

// 1. Exact 16:9 PPTX object positioning (top-left logo, top-right date, centered heading, bottom-right signature)
{
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>`);
  zip.file('ppt/presentation.xml', `<?xml version="1.0" encoding="UTF-8"?><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="${ptToEmu(960)}" cy="${ptToEmu(540)}"/></p:presentation>`);
  zip.file('ppt/_rels/presentation.xml.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/></Relationships>`);
  zip.file('ppt/media/logo.png', SAMPLE_PNG);
  zip.file('ppt/media/sig.png', SAMPLE_PNG);
  zip.file('ppt/slides/_rels/slide1.xml.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rLogo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/logo.png"/><Relationship Id="rSig" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/sig.png"/></Relationships>`);
  zip.file('ppt/slides/slide1.xml', `<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:cSld><p:spTree>
    <p:pic><p:blipFill><a:blip r:embed="rLogo"/></p:blipFill><p:spPr><a:xfrm><a:off x="${ptToEmu(40)}" y="${ptToEmu(30)}"/><a:ext cx="${ptToEmu(80)}" cy="${ptToEmu(50)}"/></a:xfrm></p:spPr></p:pic>
    <p:pic><p:blipFill><a:blip r:embed="rSig"/></p:blipFill><p:spPr><a:xfrm><a:off x="${ptToEmu(780)}" y="${ptToEmu(460)}"/><a:ext cx="${ptToEmu(140)}" cy="${ptToEmu(50)}"/></a:xfrm></p:spPr></p:pic>
    <p:sp><p:spPr><a:xfrm><a:off x="${ptToEmu(720)}" y="${ptToEmu(36)}"/><a:ext cx="${ptToEmu(200)}" cy="${ptToEmu(28)}"/></a:xfrm></p:spPr>
      <p:txBody><a:p><a:pPr algn="r"/><a:r><a:rPr sz="1200"><a:latin typeface="Arial"/></a:rPr><a:t>Date: 30 Dec 2026</a:t></a:r></a:p></p:txBody></p:sp>
    <p:sp><p:spPr><a:xfrm><a:off x="${ptToEmu(230)}" y="${ptToEmu(140)}"/><a:ext cx="${ptToEmu(500)}" cy="${ptToEmu(44)}"/></a:xfrm></p:spPr>
      <p:txBody><a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="2400" b="1"><a:latin typeface="Times New Roman"/></a:rPr><a:t>Certificate of Excellence</a:t></a:r></a:p></p:txBody></p:sp>
  </p:spTree></p:cSld>
</p:sld>`);
  const pptBuf = await zip.generateAsync({ type: 'uint8array' });
  const res = await convertPptxToVectorPdf(pptBuf, () => {}, { fontMode: 'compatible', fontLoader });
  fs.writeFileSync(path.join(OUT, 'cert_slide.pdf'), res.bytes);
  manifest.certSlide = {
    pdf: 'cert_slide.pdf',
    widthPt: 960,
    heightPt: 540,
    expectedImages: [
      { name: 'logo', x: 40, y: 30, w: 80, h: 50 },
      { name: 'signature', x: 780, y: 460, w: 140, h: 50 },
    ],
  };
}

// 2. Exact 10-page DOCX preserving page count (10 -> 10), Table on Page 2 (with empty cell & financial numbers), Paragraph on Page 3
{
  const { Document, Packer, PageBreak, Paragraph, Table, TableCell, TableRow, TextRun, WidthType, AlignmentType } = docxLib;
  const children = [];
  for (let p = 1; p <= 10; p++) {
    if (p > 1) children.push(new Paragraph({ children: [new PageBreak()] }));
    children.push(new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: `DOCVIEWER Strict Layout Page ${p} of 10`, font: 'Times New Roman', size: 32, bold: true })],
    }));
    if (p === 2) {
      children.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({ children: [new TableCell({ children: [new Paragraph('Account')] }), new TableCell({ children: [new Paragraph('Notes')] }), new TableCell({ children: [new Paragraph('Amount')] })] }),
          new TableRow({ children: [new TableCell({ children: [new Paragraph('00123')] }), new TableCell({ children: [new Paragraph('')] }), new TableCell({ children: [new Paragraph('1,25,000.50')] })] }),
          new TableRow({ children: [new TableCell({ children: [new Paragraph('00456')] }), new TableCell({ children: [new Paragraph('Adjustment')] }), new TableCell({ children: [new Paragraph('-42.50')] })] }),
        ],
      }));
    } else if (p === 3) {
      children.push(new Paragraph({ children: [new TextRun({ text: 'Unique Page Three Anchor Paragraph 987654.', font: 'Calibri', size: 22 })] }));
    }
  }
  const docxBuf = await Packer.toBuffer(new Document({ sections: [{ children }] }));
  const res = await convertDocxToVectorPdf(docxBuf, () => {}, { fontMode: 'compatible', fontLoader });
  fs.writeFileSync(path.join(OUT, 'ten_page.pdf'), res.bytes);
  manifest.tenPage = { pdf: 'ten_page.pdf', expectedPages: 10 };
}

// 3. Exact CTM image coordinates preserved in PDF -> PPTX AND PDF -> DOCX (Preserve Original Layout default!)
{
  const pageImages = [
    { bytes: new Uint8Array(SAMPLE_PNG), width: 100, height: 60, x: 42, y: 36, drawWidth: 60, drawHeight: 40, rotation: 0 },
    { bytes: new Uint8Array(SAMPLE_PNG), width: 200, height: 80, x: 410, y: 735, drawWidth: 120, drawHeight: 45, rotation: 0 },
  ];
  const textItems = [
    { str: 'Certificate Heading', transform: [20, 0, 0, 20, 200, 740], width: 180, height: 20, fontName: 'Times-Bold' },
  ];

  // PDF -> PPTX
  const pptxBlob = await buildPptxFromPdfPages([{ width: 595.28, height: 841.89, items: textItems, styles: {}, images: pageImages }]);
  fs.writeFileSync(path.join(OUT, 'positioned.pptx'), Buffer.from(await pptxBlob.arrayBuffer()));

  // PDF -> DOCX (Preserve Original Layout)
  const analysis = analyzePdfPage(textItems, {}, 595.28, 841.89, { bodySize: 12 });
  const children = buildPositionedLayoutDocxChildren(analysis, docxLib, Math.round((595.28 - 96) * 20), 841.89, pageImages);
  const docxBuf = await docxLib.Packer.toBuffer(new docxLib.Document({
    sections: [{ properties: { page: { size: { width: Math.round(595.28 * 20), height: Math.round(841.89 * 20) } } }, children }],
  }));
  fs.writeFileSync(path.join(OUT, 'positioned.docx'), docxBuf);

  manifest.positionedImages = [
    { name: 'logo', x: 42, y: 36, w: 60, h: 40 },
    { name: 'signature', x: 410, y: 735, w: 120, h: 45 },
  ];
}

fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log('Generated strict layout audit artifacts in', OUT);
