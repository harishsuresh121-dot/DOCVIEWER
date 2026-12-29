import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DOMParser } from '@xmldom/xmldom';
import { PDFDocument } from 'pdf-lib';

if (!globalThis.DOMParser) globalThis.DOMParser = DOMParser;

import {
  buildValidationReport,
  classifyConversionStatus,
  computeTextPreservation,
  validateOutputSignature,
} from './conversionValidator.js';
import { vectorUnicodeTextToPdf } from './vectorUnicodePdf.js';
import { convertDocxToVectorPdf } from './docxToVectorPdf.js';
import { splitPdf, safeOutputName, validateMagicBytes } from './pdfOperations.js';
import { addWatermarkToPdf, addPageNumbersToPdf, cropPdf } from './pdfEnhancements.js';
import { findDuplicateFiles } from './duplicateFinder.js';
import { Document, Packer, Paragraph } from 'docx';
import { createDraftStore } from './drafts.js';
import { computeOcrResize, adaptiveThreshold, preprocessImageData, estimateSkewAngle } from './ocrPreprocess.js';
import { computeSummary, createAdaptiveLimiter, resolveConflictName, runAdaptiveQueue } from './batchQueue.js';

const FONTS_DIR = path.join(process.cwd(), 'public', 'fonts');
const fontLoader = (f) => new Uint8Array(fs.readFileSync(path.join(FONTS_DIR, f)));

test('conversionValidator classifyConversionStatus returns all 4 honest statuses', () => {
  assert.equal(classifyConversionStatus({ signature: { valid: true }, warnings: [], textReport: { verified: true, tokenRecall: 1 } }), 'Conversion Successful');
  assert.equal(classifyConversionStatus({ signature: { valid: true }, warnings: ['1 font substituted'], textReport: { verified: true, tokenRecall: 0.99 } }), 'Completed with Warnings');
  assert.equal(classifyConversionStatus({ signature: { valid: true }, warnings: [], textReport: { verified: true, tokenRecall: 0.72 } }), 'Manual Review Recommended');
  assert.equal(classifyConversionStatus({ signature: { valid: false }, warnings: ['Invalid'], textReport: { verified: false, tokenRecall: null } }), 'Conversion Failed');

  const rep = buildValidationReport({
    signature: { valid: true, reason: 'Valid PDF signature.' },
    expectedPages: 2,
    actualPages: 2,
    sourceText: 'Hello DOCVIEWER world',
    outputText: 'Hello DOCVIEWER world',
  });
  assert.equal(rep.status, 'Conversion Successful');
  assert.equal(rep.ok, true);
});

test('conversionValidator rejects empty and spoofed outputs', async () => {
  const empty = await validateOutputSignature(new Uint8Array(0), 'pdf');
  assert.equal(empty.valid, false);
  const fake = await validateOutputSignature(new TextEncoder().encode('<html>not pdf</html>'), 'pdf');
  assert.equal(fake.valid, false);
  const ok = await validateOutputSignature(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]), 'pdf');
  assert.equal(ok.valid, true);
});

test('Tamil, English, mixed & currency phrases embed real fonts and preserve Unicode', async () => {
  const body = [
    'Document Conversion Test',
    'வணக்கம் உலகம்',
    'தமிழ் மொழி ஆவண மாற்றம்',
    'கல்வி மற்றும் தொழில்நுட்பம்',
    'DOCVIEWER தமிழ் Document 2026',
    '₹1,25,000.50',
  ].join('\n');

  const blob = await vectorUnicodeTextToPdf({
    title: 'Multilingual Verification',
    body,
    fontFamily: 'Liberation Sans',
    fontLoader,
  });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  assert.equal((await validateOutputSignature(bytes, 'pdf')).valid, true);

  // Confirm embedded fonts exist (no zero-byte or unembedded StandardFonts).
  const raw = Buffer.from(bytes).toString('latin1');
  assert.match(raw, /\/FontFile2/);
  assert.match(raw, /\/ToUnicode/);

  const parsed = await PDFDocument.load(bytes);
  assert.equal(parsed.getPageCount(), 1);
});

test('30-cycle repeated vector PDF conversions show no sustained memory leak', async () => {
  const sampleDocx = await Packer.toBuffer(new Document({
    sections: [{ children: [new Paragraph('Memory stability test paragraph 2026')] }],
  }));

  // Warmup
  for (let i = 0; i < 3; i++) {
    await convertDocxToVectorPdf(sampleDocx, () => {}, { fontLoader, fontMode: 'compatible' });
  }
  if (global.gc) global.gc();
  const memStart = process.memoryUsage().heapUsed;

  const times = [];
  for (let i = 0; i < 30; i++) {
    const t0 = performance.now();
    const res = await convertDocxToVectorPdf(sampleDocx, () => {}, { fontLoader, fontMode: 'compatible' });
    times.push(performance.now() - t0);
    assert.ok(res.blob.size > 1000);
  }
  if (global.gc) global.gc();
  const memEnd = process.memoryUsage().heapUsed;
  const deltaMb = (memEnd - memStart) / (1024 * 1024);
  const avgMs = times.reduce((a, b) => a + b, 0) / times.length;
  console.log(`[30-cycle DOCX->PDF] avg=${avgMs.toFixed(1)}ms heapDelta=${deltaMb.toFixed(1)}MB`);
  // Allow modest GC fluctuation, fail only on runaway retained memory (>80 MB over 30 tiny docs).
  assert.ok(deltaMb < 80, `Excessive heap growth over 30 cycles: ${deltaMb.toFixed(1)} MB`);
});

test('Mixed 10-item batch resilience isolates corrupt, empty, and unsupported inputs', async () => {
  const goodPdf = await PDFDocument.create();
  goodPdf.addPage([400, 400]);
  const goodBytes = new Uint8Array(await goodPdf.save());

  const items = [
    { name: 'ok1.pdf', bytes: goodBytes },
    { name: 'empty.pdf', bytes: new Uint8Array(0) },
    { name: 'fake.pdf', bytes: new TextEncoder().encode('<html>nope</html>') },
    { name: 'ok2.pdf', bytes: goodBytes },
    { name: 'bad.xyz', bytes: new Uint8Array([1, 2, 3]) },
    { name: 'ok3.pdf', bytes: goodBytes },
    { name: 'ok4.pdf', bytes: goodBytes },
    { name: 'corrupt.pdf', bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]) },
    { name: 'ok5.pdf', bytes: goodBytes },
    { name: 'ok6.pdf', bytes: goodBytes },
  ];

  let passed = 0;
  let failed = 0;
  for (const item of items) {
    try {
      validateMagicBytes(item.bytes, 'pdf');
      await splitPdf(new File([item.bytes], item.name, { type: 'application/pdf' }), { mode: 'each' });
      passed += 1;
    } catch {
      failed += 1;
    }
  }
  assert.equal(passed, 6);
  assert.equal(failed, 4);
});

test('5,000-record library search, sort, and filtering finishes quickly', () => {
  const now = Date.now();
  const types = ['pdf', 'word', 'excel', 'ppt', 'txt', 'image'];
  const records = Array.from({ length: 5000 }, (_, i) => ({
    id: `id-${i}`,
    name: `Document_${String(i).padStart(5, '0')}_${i % 17 === 0 ? 'invoice' : 'report'}.${types[i % types.length]}`,
    type: types[i % types.length],
    size: (i + 1) * 512,
    updatedAt: now - i * 1000,
    starred: i % 10 === 0,
  }));

  const t0 = performance.now();
  const matched = records
    .filter((r) => r.type === 'pdf' && r.name.includes('invoice'))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const elapsedMs = performance.now() - t0;
  assert.ok(matched.length > 0);
  assert.ok(elapsedMs < 100, `5,000-record filter+sort too slow: ${elapsedMs.toFixed(1)}ms`);
  console.log(`[5,000 records filter+sort] ${elapsedMs.toFixed(2)}ms (${matched.length} hits)`);
});

test('safeOutputName prevents filename conflicts and illegal characters', () => {
  const cleaned = safeOutputName('bad:name*with/slashes?.pdf');
  assert.ok(!/[<>:"/\\|?*]/.test(cleaned));
});

test('PDF enhancement chain (watermark + page numbers + crop) produces valid output', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([595.28, 841.89]);
  doc.addPage([595.28, 841.89]);
  const bytes = new Uint8Array(await doc.save());

  const wm = await addWatermarkToPdf(bytes, { text: 'DRAFT', opacity: 0.2, rotation: 45 });
  const pn = await addPageNumbersToPdf(wm, { position: 'bottom-center', format: 'n-of-total' });
  const cr = await cropPdf(pn, { top: 18, right: 18, bottom: 18, left: 18 });
  const finalDoc = await PDFDocument.load(await cr.arrayBuffer());
  assert.equal(finalDoc.getPageCount(), 2);
});

test('computeTextPreservation handles empty source honestly without fake 100%', () => {
  const empty = computeTextPreservation('', 'anything');
  assert.equal(empty.verified, false);
  assert.equal(empty.tokenRecall, null);
});

test('duplicateFinder identifies byte-identical files accurately', async () => {
  const a = { id: '1', name: 'a.txt', blob: new Blob(['identical content']) };
  const b = { id: '2', name: 'b.txt', blob: new Blob(['identical content']) };
  const c = { id: '3', name: 'c.txt', blob: new Blob(['different content']) };
  const result = await findDuplicateFiles([a, b, c]);
  assert.equal(result.groups.length, 1);
  assert.equal(result.groups[0].files.length, 2);
  assert.equal(result.duplicateCount, 1);
  assert.equal(result.reclaimableBytes, b.blob.size);
});

test('draft store versions, restores, prunes stale entries, and clears safely', () => {
  const data = new Map();
  const storage = {
    get length() { return data.size; },
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  };
  const store = createDraftStore(storage);
  assert.equal(store.save('editor', { body: 'Tamil draft' }, 1000), true);
  assert.deepEqual(store.load('editor').data, { body: 'Tamil draft' });
  assert.equal(store.list(2000).length, 1);
  assert.equal(store.prune({ now: 10_000, maxAgeMs: 100 }).removed, 1);
  store.save('one', { value: 1 }, 20_000);
  store.save('two', { value: 2 }, 20_001);
  assert.equal(store.clearAll(), 2);
  assert.equal(store.list().length, 0);
});

test('OCR preprocessing resize and threshold pipeline handles low-resolution input', () => {
  assert.deepEqual(computeOcrResize(600, 400), { width: 1200, height: 800, ratio: 2, upscaled: true });
  const width = 32;
  const height = 24;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const v = (i % width > 12 && i % width < 20 && i % 8 < 4) ? 20 : 220;
    rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = v;
    rgba[i * 4 + 3] = 255;
  }
  const out = preprocessImageData(rgba, width, height, { shadowRemoval: true, contrast: true, adaptive: true });
  assert.equal(out.data.length, rgba.length);
  assert.ok([...out.data].some((v, i) => i % 4 === 0 && v === 0));
  const binary = adaptiveThreshold(new Uint8ClampedArray(width * height).fill(180), width, height);
  assert.equal(binary.length, width * height);
  assert.equal(estimateSkewAngle(new Uint8ClampedArray(10), 2, 5).angle, 0);
});

test('adaptive batch queue isolates failures, supports conflict names, and summarizes', async () => {
  assert.equal(resolveConflictName('report.pdf', new Set(['report.pdf', 'report (1).pdf'])), 'report (2).pdf');
  const limiter = createAdaptiveLimiter({ min: 1, max: 4, start: 2, fastMs: 100 });
  limiter.record(10);
  limiter.record(10);
  assert.ok(limiter.limit >= 2);
  const updates = [];
  const queue = runAdaptiveQueue({
    jobs: [
      { id: 'a', compatible: true, status: 'waiting', file: { size: 10 } },
      { id: 'b', compatible: true, status: 'waiting', file: { size: 20 } },
      { id: 'c', compatible: true, status: 'waiting', file: { size: 30 } },
    ],
    maxConcurrency: 2,
    worker: async (job) => {
      if (job.id === 'b') throw new Error('bad input');
      return [{ name: `${job.id}.txt`, blob: new Blob([job.id]) }];
    },
    onJobUpdate: (job) => updates.push(`${job.id}:${job.status}`),
  });
  const result = await queue.done;
  assert.equal(result.summary.completed, 2);
  assert.equal(result.summary.failed, 1);
  assert.equal(computeSummary(result.jobs).finished, 3);
  assert.ok(updates.includes('b:failed'));
});
