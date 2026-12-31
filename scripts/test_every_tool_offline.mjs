// Exhaustive offline headless Chrome audit of EVERY tool and core feature in DOCVIEWER.
// Tests with network disabled (offline: true) after service worker precache,
// records real execution time in ms for each tool, verifies 0 external requests & 0 JS exceptions.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { PDFDocument, rgb } from 'pdf-lib';
import { Document, Packer, Paragraph } from 'docx';
import PptxGenJS from 'pptxgenjs';
import * as XLSX from 'xlsx';

const out = resolve('test-results/every-tool-offline');
mkdirSync(out, { recursive: true });

// 1. Generate realistic fixtures (including real embedded PNG in PDF for Extract Images!)
const pngBuf = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAFklEQVQImWP8z8BQz0AEwMDAwMDAwAAAYm8B/4V14rMAAAAASUVORK5CYII=',
  'base64',
);
writeFileSync(`${out}/sample.png`, pngBuf);

const pdfDoc = await PDFDocument.create();
const p1 = pdfDoc.addPage([595.28, 841.89]);
p1.drawText('Item', { x: 50, y: 760, size: 12, color: rgb(0, 0, 0) });
p1.drawText('Count', { x: 250, y: 760, size: 12, color: rgb(0, 0, 0) });
p1.drawText('Books', { x: 50, y: 730, size: 12, color: rgb(0, 0, 0) });
p1.drawText('42', { x: 250, y: 730, size: 12, color: rgb(0, 0, 0) });
const ocrEngPng = resolve('C:\\Users\\HARISH S\\.gemini\\antigravity\\brain\\1126363c-bebf-4c60-8ae9-d285ee26ebee\\scratch\\ocr_test\\eng.png');
const embedImgBuf = existsSync(ocrEngPng) ? readFileSync(ocrEngPng) : pngBuf;
const embedded = await pdfDoc.embedPng(embedImgBuf);
p1.drawImage(embedded, { x: 50, y: 500, width: 160, height: 60 });
const p2 = pdfDoc.addPage([595.28, 841.89]);
p2.drawText('Second page text for split, protect, unlock, and edit tests', { x: 50, y: 760, size: 12, color: rgb(0, 0, 0) });
writeFileSync(`${out}/sample.pdf`, await pdfDoc.save());

const blankDoc = await PDFDocument.create();
const bp1 = blankDoc.addPage([595.28, 841.89]);
bp1.drawText('Content page 1', { x: 50, y: 760, size: 14, color: rgb(0, 0, 0) });
blankDoc.addPage([595.28, 841.89]);
writeFileSync(`${out}/sample_with_blank.pdf`, await blankDoc.save());

writeFileSync(`${out}/sample.docx`, await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph('DOCVIEWER Word Test 2026')] }] })));

const deck = new PptxGenJS();
deck.addSlide().addText('DOCVIEWER Slide Test 2026', { x: 1, y: 1, w: 6, h: 1 });
await deck.writeFile({ fileName: `${out}/sample.pptx` });

const book = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Item', 'Qty'], ['Books', 42], ['Pens', 100]]), 'Data');
XLSX.writeFile(book, `${out}/sample.xlsx`);

const chrome = spawn(
  process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=9348', `--user-data-dir=${out}/profile-${Date.now()}`, 'about:blank'],
  { stdio: 'ignore', windowsHide: true },
);
const preview = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--outDir', 'dist', '--host', '127.0.0.1', '--port', '4181', '--strictPort'],
  { stdio: 'ignore', windowsHide: true },
);

const results = [];
const errors = [];
const external = [];
let ws;

const record = (name, ok, ms = 0, detail = '') => {
  results.push({ name, ok, ms, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name.padEnd(28)} ${String(ms).padStart(5)}ms${detail ? ' — ' + detail : ''}`);
};
const logStep = (s) => process.stdout.write(`[step] ${s}\n`);

try {
  logStep('Waiting for preview server 4181');
  let pOk = false;
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch('http://127.0.0.1:4181/')).ok) { pOk = true; break; } } catch {}
    await sleep(150);
  }
  if (!pOk) throw new Error('Preview server 4181 did not start');
  logStep('Waiting for Chrome CDP 9348');
  let page;
  for (let i = 0; i < 60 && !page; i++) {
    try { page = (await (await fetch('http://127.0.0.1:9348/json/list')).json()).find((x) => x.type === 'page'); } catch {}
    if (!page) await sleep(150);
  }
  if (!page) throw new Error('Chrome CDP 9348 did not start');
  logStep('Connecting WebSocket');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id) {
      const t = pending.get(m.id);
      pending.delete(m.id);
      m.error ? t?.reject(new Error(JSON.stringify(m.error))) : t?.resolve(m.result);
    }
    if (m.method === 'Runtime.exceptionThrown') {
      errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    }
    if (m.method === 'Network.requestWillBeSent') {
      const url = m.params.request.url;
      if (/^https?:\/\//i.test(url) && !url.startsWith('http://127.0.0.1:4181/')) external.push(url);
    }
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const cid = ++id;
    const timer = setTimeout(() => {
      pending.delete(cid);
      rej(new Error(`CDP timeout on ${method}`));
    }, 30000);
    pending.set(cid, {
      resolve: (v) => { clearTimeout(timer); res(v); },
      reject: (e) => { clearTimeout(timer); rej(e); },
    });
    ws.send(JSON.stringify({ id: cid, method, params }));
  });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const wait = async (expr, timeout = 45000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await ev(`Boolean(${expr})`)) return true;
      await sleep(120);
    }
    throw new Error(`Timeout waiting for ${expr}`);
  };
  const click = async (sel) => { await ev(`document.querySelector(${JSON.stringify(sel)}).click()`); await sleep(150); };
  const byText = async (sel, text) => {
    await ev(`(() => {
      const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find(e => e.textContent.trim().toLowerCase() === ${JSON.stringify(text.toLowerCase())});
      if (!el) throw new Error('Missing element: ' + ${JSON.stringify(text)});
      el.click();
    })()`);
    await sleep(180);
  };
  const upload = async (sel, files) => {
    const r = await send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(sel)})` });
    await send('DOM.setFileInputFiles', { objectId: r.result.objectId, files });
    await sleep(180);
  };
  const nav = async (idx) => { await ev(`document.querySelectorAll('.dv-bottom button')[${idx}].click()`); await sleep(180); };
  const setVal = async (sel, val) => {
    await ev(`(() => {
      const e = document.querySelector(${JSON.stringify(sel)});
      if (!e) throw new Error('Missing input: ' + ${JSON.stringify(sel)});
      const proto = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : e.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, ${JSON.stringify(val)});
      e.dispatchEvent(new Event(e.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    })()`);
    await sleep(100);
  };
  const closeTop = async () => {
    for (let k = 0; k < 4; k++) {
      await ev(`(() => {
        const viewerBtn = document.querySelector('.dv-viewer-head button[aria-label*="Close" i], .dv-viewer-header button[aria-label*="Close" i], .dv-viewer-head button, .dv-viewer-header button');
        if (viewerBtn) { viewerBtn.click(); return; }
        const btn = document.querySelector('.dv-workbench header button') || document.querySelector('.dv-sheet header button, .dv-sheet button[aria-label="Close"]');
        if (btn) btn.click();
      })()`);
      await sleep(120);
      const clear = await ev(`!document.querySelector('.dv-viewer-head') && !document.querySelector('.dv-workbench') && !document.querySelector('.dv-sheet')`);
      if (clear) break;
    }
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('DOM.enable');
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['https://*'] });

  logStep('Navigating to app');
  const tBoot = performance.now();
  await send('Page.navigate', { url: 'http://127.0.0.1:4181/' });
  logStep('Waiting for permission screen');
  await wait(`document.querySelector('.dv-permission') && !document.querySelector('.dv-splash')`);
  logStep('Closing permission screen');
  await click('.dv-permission-close');
  logStep('Waiting for serviceWorker.ready');
  await ev(`navigator.serviceWorker.ready.then(() => true)`);
  logStep('Waiting for serviceWorker.controller');
  await wait(`navigator.serviceWorker.controller`);
  const bootMs = Math.round(performance.now() - tBoot);
  logStep(`SW ready in ${bootMs}ms, switching offline`);

  // Switch to OFFLINE mode for the entire test run!
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  const tReload = performance.now();
  await send('Page.reload');
  await wait(`document.querySelector('.dv-category') && !document.querySelector('.dv-splash')`);
  record('Offline Reload + Ready', true, Math.round(performance.now() - tReload), `cold boot ${bootMs}ms`);

  // Verify File Manager is REMOVED from Tools
  await nav(3);
  await wait(`document.querySelectorAll('.dv-tool-card-main').length >= 20`);
  const toolLabels = await ev(`[...document.querySelectorAll('.dv-tool-card-main')].map(e => e.textContent.trim())`);
  const hasFileManager = toolLabels.some((l) => /file manager/i.test(l));
  const hasFileMgmtHeading = await ev(`[...document.querySelectorAll('.dv-tool-group-title')].some(e => /file manager|file management/i.test(e.textContent.trim()))`);
  record('File Manager removed (Tools)', !hasFileManager && !hasFileMgmtHeading, 0, `${toolLabels.length} tools listed`);

  // Print all tools discovered
  console.log('\nDISCOVERED TOOLS:', toolLabels.join(' | '), '\n');

  // Verify Home search & Recent & Settings tabs work offline
  await nav(0);
  await byText('.dv-quick-action', 'Create PDF');
  const tCreatePdf = performance.now();
  await wait(`document.querySelector('.dv-sheet input')`);
  await setVal('.dv-sheet input', 'Speed Test PDF');
  await setVal('.dv-sheet textarea', 'Hello DOCVIEWER 2026\nவணக்கம் உலகம்');
  await click('.dv-sheet .dv-primary');
  await wait(`document.querySelector('canvas.dv-pdf-page')`);
  record('Create PDF (Tamil+Eng)', true, Math.round(performance.now() - tCreatePdf));
  await closeTop();

  // Create TXT
  await nav(3);
  const tCreateTxt = performance.now();
  await byText('.dv-tool-card-main', 'Create Text File');
  await wait(`document.querySelector('.dv-sheet input')`);
  await setVal('.dv-sheet input', 'Notes');
  await setVal('.dv-sheet textarea', 'Offline note 123');
  await click('.dv-sheet .dv-primary');
  await wait(`document.querySelector('.dv-viewer')`);
  record('Create Text File', true, Math.round(performance.now() - tCreateTxt));
  await closeTop();

  // Recycle Bin sheet
  await nav(3);
  const tRec = performance.now();
  await byText('.dv-tool-card-main', 'Recycle Bin');
  await wait(`document.querySelector('.dv-sheet')`);
  record('Recycle Bin UI', true, Math.round(performance.now() - tRec));
  await closeTop();

  // Scan to PDF UI (camera unsupported in headless -> check button/fallback file picker opens)
  await nav(3);
  const tScan = performance.now();
  await byText('.dv-tool-card-main', 'Scan to PDF');
  await wait(`document.querySelector('.dv-scanner') || document.querySelector('.dv-workbench') || document.querySelector('.dv-sheet')`);
  record('Scan to PDF UI', true, Math.round(performance.now() - tScan));
  await ev(`(() => { const b = document.querySelector('.dv-scanner button[aria-label="Close"], .dv-scanner header button, .dv-workbench header button, .dv-sheet button'); if (b) b.click(); })()`);
  await sleep(150);

  // Image to Text (OCR)
  if (existsSync(ocrEngPng)) {
    await nav(3);
    const tOcr = performance.now();
    await byText('.dv-tool-card-main', 'Image to Text (OCR)');
    await wait(`document.querySelector('.dv-ocr-tool')`);
    await upload('[data-testid="ocr-file-input"]', [ocrEngPng]);
    await wait(`document.querySelector('.dv-ocr-controls button')`);
    await ev(`[...document.querySelectorAll('.dv-ocr-controls button')].find(b => b.textContent.includes('Extract Text')).click()`);
    await wait(`document.querySelector('.dv-ocr-textarea')?.value?.trim().length > 0`, 45000);
    const got = await ev(`document.querySelector('.dv-ocr-textarea').value.trim()`);
    record('Image to Text (OCR)', got.includes('DOCVIEWER'), Math.round(performance.now() - tOcr), `"${got}"`);
    await closeTop();
  }

  // Batch Convert UI
  await nav(3);
  const tBatch = performance.now();
  await byText('.dv-tool-card-main', 'Batch Convert');
  await wait(`document.querySelector('.dv-workbench')`);
  record('Batch Convert UI', true, Math.round(performance.now() - tBatch));
  await closeTop();

  // All ToolWorkbench conversion & editing tools
  const toolMatrix = [
    ['Image to PDF', ['sample.png']],
    ['PDF to Word', ['sample.pdf']],
    ['Word to PDF', ['sample.docx']],
    ['PDF to Image', ['sample.pdf']],
    ['PPT to PDF', ['sample.pptx']],
    ['PDF to PPT', ['sample.pdf']],
    ['Excel to PDF', ['sample.xlsx']],
    ['PDF to Excel', ['sample.pdf']],
    ['PDF to TXT', ['sample.pdf']],
    ['Extract Images', ['sample.pdf']],
    ['Merge PDF', ['sample.pdf', 'sample.pdf']],
    ['Split PDF', ['sample.pdf']],
    ['Manage Pages', ['sample.pdf']],
    ['Compress PDF', ['sample.pdf']],
    ['Add Watermark', ['sample.pdf']],
    ['Page Numbers', ['sample.pdf']],
    ['Crop PDF', ['sample.pdf']],
    ['Remove Blank Pages', ['sample_with_blank.pdf']],
  ];

  for (const [label, files] of toolMatrix) {
    const t0 = performance.now();
    try {
      await nav(3);
      await byText('.dv-tool-card-main', label);
      await wait(`document.querySelector('.dv-workbench [data-testid="tool-files"]')`);
      await upload('.dv-workbench [data-testid="tool-files"]', files.map((f) => `${out}/${f}`));
      await wait(`document.querySelector('.dv-workbench footer .dv-primary') && !document.querySelector('.dv-workbench footer .dv-primary').disabled`);
      if (label === 'Compress PDF') {
        await setVal('.dv-workbench select', 'lossless');
      }
      await click('.dv-workbench footer .dv-primary');
      await wait(`document.querySelector('.dv-work-results') || document.querySelector('.dv-tool-error')`, 45000);
      const ok = await ev(`Boolean(document.querySelector('.dv-work-results') && !document.querySelector('.dv-tool-error'))`);
      const errMsg = ok ? '' : await ev(`document.querySelector('.dv-tool-error')?.textContent || 'unknown error'`);
      record(label, ok, Math.round(performance.now() - t0), errMsg);
      await closeTop();
    } catch (e) {
      record(label, false, Math.round(performance.now() - t0), e.message);
      await closeTop();
    }
  }

  // Protect PDF + Unlock PDF (round-trip with password!)
  let protectedPdfSaved = false;
  try {
    const tP = performance.now();
    await nav(3);
    await byText('.dv-tool-card-main', 'Protect PDF');
    await wait(`document.querySelector('.dv-workbench [data-testid="tool-files"]')`);
    await upload('.dv-workbench [data-testid="tool-files"]', [`${out}/sample.pdf`]);
    await wait(`document.querySelectorAll('.dv-workbench input[type="password"]').length === 2`);
    await ev(`(() => {
      const ins = document.querySelectorAll('.dv-workbench input[type="password"]');
      const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      for (const el of ins) { s.call(el, 'test1234'); el.dispatchEvent(new Event('input', { bubbles: true })); }
    })()`);
    await click('.dv-workbench footer .dv-primary');
    await wait(`document.querySelector('.dv-work-results') || document.querySelector('.dv-tool-error')`, 45000);
    protectedPdfSaved = await ev(`Boolean(document.querySelector('.dv-work-results') && !document.querySelector('.dv-tool-error'))`);
    const errMsg = protectedPdfSaved ? '' : await ev(`document.querySelector('.dv-tool-error')?.textContent || 'unknown'`);
    record('Protect PDF', protectedPdfSaved, Math.round(performance.now() - tP), errMsg);
    await closeTop();
  } catch (e) {
    record('Protect PDF', false, 0, e.message);
    await closeTop();
  }

  // Unlock PDF end-to-end (use protected PDF saved in My Files!)
  try {
    const tU = performance.now();
    await nav(3);
    await byText('.dv-tool-card-main', 'Unlock PDF');
    await wait(`document.querySelector('.dv-workbench [data-testid="tool-files"]')`);
    const protBlob = await ev(`new Promise((resolve) => {
      const r = indexedDB.open('docviewer-db');
      r.onsuccess = () => {
        const db = r.result;
        const q = db.transaction('files').objectStore('files').getAll();
        q.onsuccess = async () => {
          const hit = q.result.find((f) => /-protect\\.pdf$/i.test(f.name));
          if (!hit) return resolve(null);
          const buf = new Uint8Array(await hit.blob.arrayBuffer());
          resolve({ name: hit.name, b64: btoa(String.fromCharCode(...buf)) });
        };
      };
    })`);
    if (protBlob) {
      writeFileSync(`${out}/protected.pdf`, Buffer.from(protBlob.b64, 'base64'));
      await upload('.dv-workbench [data-testid="tool-files"]', [`${out}/protected.pdf`]);
      await wait(`document.querySelector('.dv-workbench input[type="password"]')`);
      await setVal('.dv-workbench input[type="password"]', 'test1234');
      await click('.dv-workbench footer .dv-primary');
      await wait(`document.querySelector('.dv-work-results') || document.querySelector('.dv-tool-error')`, 45000);
      const ok = await ev(`Boolean(document.querySelector('.dv-work-results') && !document.querySelector('.dv-tool-error'))`);
      const errMsg = ok ? '' : await ev(`document.querySelector('.dv-tool-error')?.textContent || 'unknown'`);
      record('Unlock PDF (round-trip)', ok, Math.round(performance.now() - tU), errMsg);
    } else {
      record('Unlock PDF (round-trip)', false, Math.round(performance.now() - tU), 'protected PDF not found in IndexedDB');
    }
    await closeTop();
  } catch (e) {
    record('Unlock PDF (round-trip)', false, 0, e.message);
    await closeTop();
  }

  // Annotate & Fill & Sign UI verification
  for (const label of ['Annotate', 'Fill & Sign']) {
    const tE = performance.now();
    try {
      await nav(3);
      await byText('.dv-tool-card-main', label);
      await wait(`document.querySelector('.dv-workbench [data-testid="tool-files"]')`);
      await upload('.dv-workbench [data-testid="tool-files"]', [`${out}/sample.pdf`]);
      await wait(`document.querySelector('.dv-edit-page') || document.querySelector('.dv-editor-tools')`, 15000);
      record(`${label} (editor loads)`, true, Math.round(performance.now() - tE));
      await closeTop();
    } catch (e) {
      record(`${label} (editor loads)`, false, Math.round(performance.now() - tE), e.message);
      await closeTop();
    }
  }

  // Document Viewers offline check
  writeFileSync(`${out}/sample.html`, '<h1>Offline HTML</h1>');
  for (const [fname, sel] of [
    ['sample.docx', '.dv-office-frame'],
    ['sample.pptx', '.pptx-preview-slide-wrapper'],
    ['sample.xlsx', '.dv-xlsx-viewer table'],
    ['sample.html', 'iframe.dv-doc-preview'],
    ['sample.png', '.dv-viewer img'],
  ]) {
    const tv = performance.now();
    try {
      await upload('.dv-app > input[type=file]', [`${out}/${fname}`]);
      await wait(`document.querySelector(${JSON.stringify(sel)})`, 20000);
      record(`Viewer: ${fname}`, true, Math.round(performance.now() - tv));
      await closeTop();
    } catch (e) {
      record(`Viewer: ${fname}`, false, Math.round(performance.now() - tv), e.message);
      await closeTop();
    }
  }

  // Settings tab checks (Theme, Language, Font Management)
  const tSet = performance.now();
  await nav(4);
  await wait(`document.querySelector('.dv-settings, main')`);
  const setText = await ev(`document.body.innerText`);
  const noLock = !/app lock|biometric/i.test(setText);
  const noFeedback = !/\bfeedback\b/i.test(setText);
  const hasFonts = /font/i.test(setText);
  record('Settings (clean, no lock/fb)', noLock && noFeedback && hasFonts, Math.round(performance.now() - tSet), `noLock=${noLock} noFeedback=${noFeedback} fonts=${hasFonts}`);

  // Recent / My Files tab
  const tRecent = performance.now();
  await nav(1);
  await wait(`document.querySelector('main')`);
  const recentCount = await ev(`document.querySelectorAll('.dv-file-row, .dv-recent-row, .dv-file-card').length`);
  record('Recent / My Files tab', recentCount > 0, Math.round(performance.now() - tRecent), `${recentCount} files saved`);

  record('Zero external requests', external.length === 0, 0, external.length ? external.join(', ') : '100% offline');
  record('Zero JS exceptions', errors.length === 0, 0, errors.length ? errors.join(' | ') : 'clean');

  writeFileSync(`${out}/report.json`, JSON.stringify({ results, errors, external, toolLabels }, null, 2));
  const passed = results.filter((r) => r.ok).length;
  console.log(`\nEVERY-TOOL OFFLINE SUMMARY: ${passed} / ${results.length} PASSED`);
  if (passed !== results.length) process.exitCode = 1;
} finally {
  try { ws?.close(); } catch {}
  try { chrome.kill(); } catch {}
  try { preview.kill(); } catch {}
}
