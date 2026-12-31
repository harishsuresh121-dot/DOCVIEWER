import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';
import { Document, Packer, Paragraph, TextRun } from 'docx';
import { PDFDocument } from 'pdf-lib';

if (!globalThis.DOMParser) globalThis.DOMParser = DOMParser;

import {
  hasInvalidXmlChars,
  safeParseXml,
  sanitizeOoxmlZipBytes,
  sanitizeXmlString,
} from './xmlSanitize.js';
import { convertDocxToVectorPdf } from './docxToVectorPdf.js';

const FONTS_DIR = path.join(process.cwd(), 'public', 'fonts');
const fontLoader = (f) => new Uint8Array(fs.readFileSync(path.join(FONTS_DIR, f)));

test('sanitizeXmlString strips illegal XML 1.0 chars and entities while keeping Unicode & whitespace', () => {
  const dirty = '<w:t>Hello\u0001World\u0000&#1;&#x1;&#x0B;&#12;\t\nTamil: வணக்கம் ₹50</w:t>';
  assert.equal(hasInvalidXmlChars(dirty), true);
  const clean = sanitizeXmlString(dirty);
  assert.equal(hasInvalidXmlChars(clean), false);
  assert.equal(clean, '<w:t>HelloWorld\t\nTamil: வணக்கம் ₹50</w:t>');
});

test('safeParseXml parses dirty XML without parsererror', () => {
  const doc = safeParseXml('<root><item>Data\u0001Analytics &#1; &#x01; 2026</item></root>');
  assert.equal(doc.getElementsByTagName('parsererror').length, 0);
  assert.equal(doc.getElementsByTagName('item')[0].textContent, 'DataAnalytics   2026');
});

test('sanitizeOoxmlZipBytes + convertDocxToVectorPdf recover real DOCX containing Char value 1', async () => {
  const baseBuf = await Packer.toBuffer(new Document({
    sections: [{
      children: [
        new Paragraph({
          children: [new TextRun({ text: 'DATA ANALYTICS ASSIGNMENT 2', font: 'Calibri', size: 28, bold: true })],
        }),
        new Paragraph({
          children: [new TextRun({ text: 'MARKER_CONTROL_CHAR', font: 'Calibri', size: 24 })],
        }),
      ],
    }],
  }));

  // Inject raw \x01 and &#1; right inside word/document.xml (reproduces exact user bug!).
  const zip = await JSZip.loadAsync(baseBuf);
  const xml = await zip.file('word/document.xml').async('string');
  const corruptedXml = xml.replace('MARKER_CONTROL_CHAR', 'Clean\u0001Text &#1; Recovered');
  zip.file('word/document.xml', corruptedXml);
  const dirtyArrayBuf = await zip.generateAsync({ type: 'arraybuffer' });

  const sanitizedBuf = await sanitizeOoxmlZipBytes(dirtyArrayBuf);
  const checkZip = await JSZip.loadAsync(sanitizedBuf);
  const cleanXml = await checkZip.file('word/document.xml').async('string');
  assert.equal(hasInvalidXmlChars(cleanXml), false);
  assert.ok(cleanXml.includes('CleanText  Recovered'));

  const result = await convertDocxToVectorPdf(sanitizedBuf, () => {}, { fontMode: 'compatible', fontLoader });
  assert.ok(result?.blob?.size > 1000);
  assert.ok(result.stats.textCount > 0);
  const parsed = await PDFDocument.load(await result.blob.arrayBuffer());
  assert.equal(parsed.getPageCount(), 1);
});
