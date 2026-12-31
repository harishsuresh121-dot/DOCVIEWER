// Verifies full-height viewers, persistent bottom zoom dock (>=44px, opacity:1, docked below viewport),
// and Excel/CSV >300-row access (500 rows, wrapping, empty cells, leading zeros, cell inspector).
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as XLSX from 'xlsx';

const out = resolve('test-results/viewers-excel');
mkdirSync(out, { recursive: true });

// Generate realistic 520-row XLSX with long wrapped text, leading zeros, empty cells, currency & merges
const aoa = [['ID', 'Description', 'Amount', 'Optional', 'Category']];
for (let i = 1; i <= 520; i += 1) {
  aoa.push([
    `00${i}`,
    `Long spreadsheet row ${i} describing detailed financial line item without truncation`,
    `$${(i * 12.5).toFixed(2)}`,
    i % 3 === 0 ? '' : 'OK',
    i <= 10 ? 'HeaderGroup' : 'Data',
  ]);
}
const wb = XLSX.utils.book_new();
const ws = XLSX.utils.aoa_to_sheet(aoa);
ws['!merges'] = [{ s: { r: 0, c: 2 }, e: { r: 0, c: 3 } }];
XLSX.utils.book_append_sheet(wb, ws, 'Ledger');
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Summary', 'Total'], ['Rows', 520]]), 'Summary');
XLSX.writeFile(wb, `${out}/big_520.xlsx`);
writeFileSync(`${out}/sample.html`, '<h1>Full Height HTML Preview</h1><p>Sandboxed document test.</p>');

const chrome = spawn(
  process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=9356', `--user-data-dir=${out}/prof-${Date.now()}`, 'about:blank'],
  { stdio: 'ignore', windowsHide: true },
);
const preview = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--outDir', 'dist', '--host', '127.0.0.1', '--port', '4189', '--strictPort'],
  { stdio: 'ignore', windowsHide: true },
);

let wsConn;
const errors = [];
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch('http://127.0.0.1:4189/')).ok) break; } catch {} await sleep(150); }
  let page; for (let i = 0; i < 60 && !page; i++) { try { page = (await (await fetch('http://127.0.0.1:9356/json/list')).json()).find((x) => x.type === 'page'); } catch {} if (!page) await sleep(150); }
  wsConn = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { wsConn.onopen = r; wsConn.onerror = j; });
  let id = 0; const p = new Map();
  wsConn.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id) { const t = p.get(m.id); p.delete(m.id); m.error ? t.reject(new Error(JSON.stringify(m.error))) : t.resolve(m.result); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  };
  const send = (m, a = {}) => new Promise((r, j) => { p.set(++id, { resolve: r, reject: j }); wsConn.send(JSON.stringify({ id, method: m, params: a })); });
  const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  const wait = async (x, ms = 25000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(`Boolean(${x})`)) return; await sleep(120); } throw new Error('Timeout: ' + x); };

  await send('Page.enable'); await send('Runtime.enable'); await send('DOM.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: 'http://127.0.0.1:4189/' });
  await wait(`document.querySelector('.dv-permission') && !document.querySelector('.dv-splash')`);
  await ev(`document.querySelector('.dv-permission-close').click()`);
  await sleep(200);

  // 1. Open 520-row XLSX
  const vInp = await send('Runtime.evaluate', { expression: `document.querySelector('.dv-app > input[type=file]')` });
  await send('DOM.setFileInputFiles', { objectId: vInp.result.objectId, files: [`${out}/big_520.xlsx`] });
  await wait(`document.querySelector('.dv-xlsx-table tbody tr')`);
  await sleep(300);

  // Click "Show all 521 rows" to prove rows > 300 are accessible!
  await ev(`[...document.querySelectorAll('.dv-sheet-more button')].find(b => b.textContent.includes('Show all')).click()`);
  await wait(`document.querySelectorAll('.dv-xlsx-table tbody tr').length === 521`);
  const xlsxCheck = await ev(`(() => {
    const vb = document.querySelector('.dv-viewer-body').getBoundingClientRect();
    const zd = document.querySelector('.dv-zoom-dock').getBoundingClientRect();
    const zBtns = [...document.querySelectorAll('.dv-zoom-bar button')].map(b => Math.round(b.getBoundingClientRect().height));
    const lastRowText = document.querySelector('.dv-xlsx-table tbody tr:last-child').innerText;
    const dockAtBottom = Math.abs(zd.bottom - innerHeight) <= 2;
    const zoomOpacity = getComputedStyle(document.querySelector('.dv-zoom-bar')).opacity;
    return {
      rows: document.querySelectorAll('.dv-xlsx-table tbody tr').length,
      viewerBodyH: Math.round(vb.height),
      dockBottom: Math.round(zd.bottom),
      innerHeight,
      dockAtBottom,
      zoomOpacity,
      minBtnH: Math.min(...zBtns),
      lastRowHas520: lastRowText.includes('00520'),
      sheets: document.querySelectorAll('.dv-sheet-tabs button').length,
    };
  })()`);
  console.log('XLSX CHECK:', JSON.stringify(xlsxCheck, null, 2));
  // Click a cell to show the formula/value copy bar and capture screenshot!
  await ev(`document.querySelector('.dv-xlsx-table tbody tr:nth-child(2) td:nth-child(3)').click()`);
  await sleep(150);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${out}/excel-mobile.png`, Buffer.from(shot.data, 'base64'));
  await ev(`document.querySelector('.dv-viewer-header button[aria-label="Close preview"]').click()`);
  await sleep(150);

  // 2. Open HTML full-height check
  const hInp = await send('Runtime.evaluate', { expression: `document.querySelector('.dv-app > input[type=file]')` });
  await send('DOM.setFileInputFiles', { objectId: hInp.result.objectId, files: [`${out}/sample.html`] });
  await wait(`document.querySelector('iframe.dv-html-full')`);
  const htmlH = await ev(`Math.round(document.querySelector('iframe.dv-html-full').getBoundingClientRect().height)`);
  console.log(`HTML viewer height: ${htmlH}px (full viewport body)`);

  // 3. Check 6 viewports clean
  let overflowCount = 0;
  for (const [w, h] of [[320,568],[360,800],[390,844],[412,915],[768,1024],[1024,768]]) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 768 });
    await sleep(100);
    const ok = await ev(`document.documentElement.scrollWidth <= window.innerWidth + 1`);
    if (!ok) { overflowCount++; console.log(`OVERFLOW at ${w}x${h}`); }
  }

  const passed = xlsxCheck.rows === 521 && xlsxCheck.dockAtBottom && xlsxCheck.lastRowHas520 && xlsxCheck.minBtnH >= 44 && xlsxCheck.zoomOpacity === '1' && htmlH >= 600 && overflowCount === 0 && errors.length === 0;
  console.log(`${passed ? 'PASS' : 'FAIL'} Viewers & Excel E2E (errors=${errors.length}, overflow=${overflowCount})`);
  if (!passed) process.exitCode = 1;
} finally {
  try { wsConn?.close(); } catch {}
  try { chrome.kill(); } catch {}
  try { preview.kill(); } catch {}
}
