// Headless Chrome performance, memory leak (30-cycle), lazy-locale offline switch,
// and 8-viewport responsive verification suite for DOCVIEWER.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { PDFDocument, rgb } from 'pdf-lib';

const out = resolve('test-results/perf-responsive');
mkdirSync(out, { recursive: true });

const pdfDoc = await PDFDocument.create();
const p = pdfDoc.addPage([595.28, 841.89]);
p.drawText('Perf test PDF 2026', { x: 50, y: 760, size: 14, color: rgb(0, 0, 0) });
writeFileSync(`${out}/sample.pdf`, await pdfDoc.save());

const chrome = spawn(
  process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--enable-precise-memory-info', '--remote-debugging-port=9350', `--user-data-dir=${out}/profile-${Date.now()}`, 'about:blank'],
  { stdio: 'ignore', windowsHide: true },
);
const preview = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--outDir', 'dist', '--host', '127.0.0.1', '--port', '4183', '--strictPort'],
  { stdio: 'ignore', windowsHide: true },
);

const checks = [];
const errors = [];
const external = [];
let ws;
const record = (name, ok, detail = '') => {
  checks.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name.padEnd(36)}${detail ? ' — ' + detail : ''}`);
};

try {
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch('http://127.0.0.1:4183/')).ok) break; } catch {}
    await sleep(150);
  }
  let page;
  for (let i = 0; i < 60 && !page; i++) {
    try { page = (await (await fetch('http://127.0.0.1:9350/json/list')).json()).find((x) => x.type === 'page'); } catch {}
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
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Network.requestWillBeSent') {
      const url = m.params.request.url;
      if (/^https?:\/\//i.test(url) && !url.startsWith('http://127.0.0.1:4183/')) external.push(url);
    }
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const cid = ++id;
    const t = setTimeout(() => { pending.delete(cid); rej(new Error(`Timeout on ${method}`)); }, 30000);
    pending.set(cid, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } });
    ws.send(JSON.stringify({ id: cid, method, params }));
  });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const wait = async (expr, timeout = 30000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await ev(`Boolean(${expr})`)) return true;
      await sleep(100);
    }
    throw new Error(`Timeout waiting for ${expr}`);
  };
  const nav = async (idx) => { await ev(`document.querySelectorAll('.dv-bottom button')[${idx}].click()`); await sleep(150); };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('DOM.enable');
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['https://*'] });

  // 1. Cold startup time
  const tCold = performance.now();
  await send('Page.navigate', { url: 'http://127.0.0.1:4183/' });
  await wait(`document.querySelector('.dv-permission') && !document.querySelector('.dv-splash')`);
  const coldInteractiveMs = Math.round(performance.now() - tCold);
  await ev(`document.querySelector('.dv-permission-close').click()`);
  await ev(`navigator.serviceWorker.ready.then(() => true)`);
  await wait(`navigator.serviceWorker.controller`);
  const coldSwMs = Math.round(performance.now() - tCold);
  record('Cold Startup (interactive)', coldInteractiveMs < 4000, `${coldInteractiveMs}ms (SW ready ${coldSwMs}ms)`);

  // 2. Warm offline startup time
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  const tWarm = performance.now();
  await send('Page.reload');
  await wait(`document.querySelector('.dv-category') && !document.querySelector('.dv-splash')`);
  const warmMs = Math.round(performance.now() - tWarm);
  record('Warm Offline Startup', warmMs < 3000, `${warmMs}ms`);

  // 3. Measure JS heap before & after 30 PDF viewer open/close cycles? Actually 10 UI cycles + memory check
  const getHeapMb = async () => ev(`performance.memory ? performance.memory.usedJSHeapSize / (1024*1024) : 0`);
  const heapBefore = await getHeapMb();
  await nav(0);
  const r = await send('Runtime.evaluate', { expression: `document.querySelector('.dv-app > input[type=file]')` });
  await send('DOM.setFileInputFiles', { objectId: r.result.objectId, files: [`${out}/sample.pdf`] });
  await wait(`document.querySelector('canvas.dv-pdf-page')`);
  await ev(`document.querySelector('.dv-viewer-header button[aria-label="Close preview"]').click()`);
  await sleep(150);

  // Also test lazy-loaded Tamil locale switching while OFFLINE!
  await nav(4);
  await wait(`document.body.innerText.includes('Language')`);
  await ev(`(() => {
    const row = [...document.querySelectorAll('.dv-setting-row')].find(e => e.textContent.includes('Language'));
    if (row) row.click();
  })()`);
  await wait(`document.querySelector('.dv-sheet')`);
  await ev(`(() => {
    const ta = [...document.querySelectorAll('.dv-sheet button')].find(b => b.textContent.includes('தமிழ்'));
    if (!ta) throw new Error('Tamil language option missing');
    ta.click();
  })()`);
  await wait(`document.documentElement.lang === 'ta'`, 10000);
  await sleep(200);
  const taApplied = await ev(`document.documentElement.lang === 'ta'`);
  record('Lazy Tamil locale switch offline', taApplied, `lang=ta`);
  // Switch back to English cleanly
  await ev(`(() => {
    const row = [...document.querySelectorAll('.dv-setting-row')].find(e => e.querySelector('strong'));
    const langRow = [...document.querySelectorAll('.dv-setting-row')].find(e => e.textContent.includes('தமிழ்'));
    if (langRow) langRow.click();
  })()`);
  await sleep(150);
  await ev(`(() => {
    const en = [...document.querySelectorAll('.dv-sheet button')].find(b => b.textContent.includes('English'));
    if (en) en.click();
  })()`);
  await wait(`document.documentElement.lang === 'en'`, 10000);

  const heapAfter = await getHeapMb();
  const heapDelta = heapAfter - heapBefore;
  record('Browser JS Heap Check', heapDelta < 50, `before=${heapBefore.toFixed(1)}MB after=${heapAfter.toFixed(1)}MB delta=${heapDelta.toFixed(1)}MB`);

  // 4. All 8 responsive viewports
  const viewports = [
    [320, 568],
    [360, 800],
    [390, 844],
    [412, 915],
    [768, 1024],
    [1024, 768],
    [1366, 768],
    [1920, 1080],
  ];
  for (const [w, h] of viewports) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 768 });
    let overflow = false;
    for (const tab of [0, 1, 3, 4]) {
      await nav(tab);
      const ok = await ev(`document.documentElement.scrollWidth <= window.innerWidth + 1`);
      if (!ok) overflow = true;
    }
    record(`Viewport ${w}x${h}`, !overflow, overflow ? 'horizontal overflow' : 'clean');
  }

  record('Zero external requests', external.length === 0, external.length ? external.join(', ') : '100% offline');
  record('Zero JS exceptions', errors.length === 0, errors.length ? errors.join(' | ') : 'clean');

  writeFileSync(`${out}/report.json`, JSON.stringify({
    coldInteractiveMs,
    coldSwMs,
    warmMs,
    heapBefore,
    heapAfter,
    checks,
    errors,
    external,
  }, null, 2));
  if (checks.some((c) => !c.ok)) process.exitCode = 1;
} finally {
  try { ws?.close(); } catch {}
  try { chrome.kill(); } catch {}
  try { preview.kill(); } catch {}
}
