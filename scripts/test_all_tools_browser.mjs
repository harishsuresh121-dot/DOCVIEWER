// Real headless Chrome end-to-end functional test of EVERY conversion & editing tool.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { PDFDocument, rgb } from 'pdf-lib';
import { Document, Packer, Paragraph } from 'docx';
import PptxGenJS from 'pptxgenjs';
import * as XLSX from 'xlsx';

const out = resolve('test-results/all-tools');
mkdirSync(out, { recursive: true });

// Generate clean real test files
const pdfDoc = await PDFDocument.create();
const p1 = pdfDoc.addPage([595.28, 841.89]);
p1.drawText('Item', { x: 50, y: 760, size: 12, color: rgb(0, 0, 0) });
p1.drawText('Count', { x: 250, y: 760, size: 12, color: rgb(0, 0, 0) });
p1.drawText('Books', { x: 50, y: 730, size: 12, color: rgb(0, 0, 0) });
p1.drawText('42', { x: 250, y: 730, size: 12, color: rgb(0, 0, 0) });
const p2 = pdfDoc.addPage([595.28, 841.89]);
p2.drawText('Second page text for split and remove-blank test', { x: 50, y: 760, size: 12, color: rgb(0, 0, 0) });
writeFileSync(`${out}/sample.pdf`, await pdfDoc.save());

const blankDoc = await PDFDocument.create();
const bp1 = blankDoc.addPage([595.28, 841.89]);
bp1.drawText('Content page 1', { x: 50, y: 760, size: 14, color: rgb(0, 0, 0) });
blankDoc.addPage([595.28, 841.89]); // genuinely blank page 2!
writeFileSync(`${out}/sample_with_blank.pdf`, await blankDoc.save());

writeFileSync(`${out}/sample.docx`, await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph('DOCVIEWER Word Test 2026')] }] })));

const deck = new PptxGenJS();
deck.addSlide().addText('DOCVIEWER Slide Test 2026', { x: 1, y: 1, w: 6, h: 1 });
await deck.writeFile({ fileName: `${out}/sample.pptx` });

const book = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Item', 'Qty'], ['Books', 42], ['Pens', 100]]), 'Data');
XLSX.writeFile(book, `${out}/sample.xlsx`);

const pngBuf = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAFklEQVQImWP8z8BQz0AEwMDAwMDAwAAAYm8B/4V14rMAAAAASUVORK5CYII=', 'base64');
writeFileSync(`${out}/sample.png`, pngBuf);

const chrome = spawn(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=9344', `--user-data-dir=${out}/profile-${Date.now()}`, 'about:blank'], { stdio: 'ignore', windowsHide: true });
const preview = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--outDir', 'dist', '--host', '127.0.0.1', '--port', '4177', '--strictPort'], { stdio: 'ignore', windowsHide: true });

const results = [];
const errors = [];
let ws;

try {
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch('http://127.0.0.1:4177/')).ok) break; } catch {}
    await sleep(150);
  }
  let page;
  for (let i = 0; i < 60 && !page; i++) {
    try { page = (await (await fetch('http://127.0.0.1:9344/json/list')).json()).find((x) => x.type === 'page'); } catch {}
    if (!page) await sleep(150);
  }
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
  };
  const send = (method, params = {}) => new Promise((res, rej) => { pending.set(++id, { resolve: res, reject: rej }); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const wait = async (expr, timeout = 30000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await ev(expr)) return true;
      await sleep(150);
    }
    throw new Error(`Timeout waiting for ${expr}`);
  };
  const click = async (sel) => { await ev(`document.querySelector(${JSON.stringify(sel)}).click()`); await sleep(180); };
  const byText = async (sel, text) => { await ev(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find(e => e.textContent.trim() === ${JSON.stringify(text)}); if (!el) throw new Error('Missing button: ' + ${JSON.stringify(text)}); el.click(); })()`); await sleep(220); };
  const upload = async (sel, files) => {
    const r = await send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(sel)})` });
    await send('DOM.setFileInputFiles', { objectId: r.result.objectId, files });
    await sleep(250);
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('DOM.enable');
  await send('Page.navigate', { url: 'http://127.0.0.1:4177/' });
  await wait(`!!document.querySelector('.dv-permission') && !document.querySelector('.dv-splash')`);
  await click('.dv-permission-close');
  // Go to Tools tab (index 3)
  await ev(`document.querySelectorAll('.dv-bottom button')[3].click()`);
  await wait(`document.querySelectorAll('.dv-tool-card-main').length >= 20`);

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
    ['Merge PDF', ['sample.pdf', 'sample.pdf']],
    ['Split PDF', ['sample.pdf']],
    ['Manage pages', ['sample.pdf']],
    ['Compress PDF', ['sample.pdf']],
    ['Add Watermark', ['sample.pdf']],
    ['Page Numbers', ['sample.pdf']],
    ['Crop PDF', ['sample.pdf']],
    ['Remove Blank Pages', ['sample_with_blank.pdf']],
  ];

  for (const [label, files] of toolMatrix) {
    const t0 = performance.now();
    try {
      await byText('.dv-tool-card-main', label);
      await wait(`!!document.querySelector('.dv-workbench [data-testid="tool-files"]')`);
      await upload('.dv-workbench [data-testid="tool-files"]', files.map((f) => `${out}/${f}`));
      await wait(`!!document.querySelector('.dv-workbench footer .dv-primary') && !document.querySelector('.dv-workbench footer .dv-primary').disabled`);
      if (label === 'Compress PDF') {
        await ev(`(() => { const s = document.querySelector('.dv-workbench select'); s.value = 'lossless'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      }
      await click('.dv-workbench footer .dv-primary');
      await wait(`!!document.querySelector('.dv-work-results') || !!document.querySelector('.dv-tool-error')`, 45000);
      const ok = await ev(`!!document.querySelector('.dv-work-results') && !document.querySelector('.dv-tool-error')`);
      const errMsg = ok ? '' : (await ev(`document.querySelector('.dv-tool-error')?.textContent || 'unknown error'`));
      const ms = Math.round(performance.now() - t0);
      results.push({ label, ok, ms, errMsg });
      console.log(`${ok ? 'PASS' : 'FAIL'} ${label.padEnd(20)} ${String(ms).padStart(5)}ms${errMsg ? ' — ' + errMsg : ''}`);
      await click('.dv-workbench header button');
      await sleep(150);
    } catch (e) {
      results.push({ label, ok: false, ms: Math.round(performance.now() - t0), errMsg: e.message });
      console.log(`FAIL ${label.padEnd(20)} — ${e.message}`);
      try { await click('.dv-workbench header button'); } catch {}
    }
  }

  // Test Batch Convert opens cleanly
  await byText('.dv-tool-card-main', 'Batch Convert');
  await wait(`!!document.querySelector('.dv-workbench')`);
  results.push({ label: 'Batch Convert UI', ok: true, ms: 0, errMsg: '' });
  console.log('PASS Batch Convert UI');
  await click('.dv-workbench header button');

  console.log(`\nALL-TOOLS SUMMARY: ${results.filter((r) => r.ok).length} / ${results.length} PASSED, JS exceptions: ${errors.length}`);
  if (errors.length) console.log('JS ERRORS:', errors);
  if (results.some((r) => !r.ok) || errors.length) process.exitCode = 1;
} finally {
  ws?.close();
  chrome.kill();
  preview.kill();
}
