// Real headless Chrome E2E test for the standalone offline Image to Text (OCR) tool.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const out = resolve('test-results/ocr-tool');
mkdirSync(out, { recursive: true });

const SCRATCH = 'C:\\Users\\HARISH S\\.gemini\\antigravity\\brain\\1126363c-bebf-4c60-8ae9-d285ee26ebee\\scratch\\ocr_test';
const engPng = resolve(SCRATCH, 'eng.png');
const tamPng = resolve(SCRATCH, 'tam.png');
if (!existsSync(engPng) || !existsSync(tamPng)) {
  throw new Error('Missing OCR test fixture PNGs in scratch/ocr_test');
}

const chrome = spawn(
  process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=9346', `--user-data-dir=${out}/profile-${Date.now()}`, 'about:blank'],
  { stdio: 'ignore', windowsHide: true },
);
const preview = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--outDir', 'dist', '--host', '127.0.0.1', '--port', '4179', '--strictPort'],
  { stdio: 'ignore', windowsHide: true },
);

const errors = [];
const externalRequests = [];
let ws;

try {
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch('http://127.0.0.1:4179/')).ok) break; } catch {}
    await sleep(150);
  }
  let page;
  for (let i = 0; i < 60 && !page; i++) {
    try { page = (await (await fetch('http://127.0.0.1:9346/json/list')).json()).find((x) => x.type === 'page'); } catch {}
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
    if (m.method === 'Network.requestWillBeSent') {
      const url = m.params.request.url;
      if (/^https?:\/\//i.test(url) && !url.startsWith('http://127.0.0.1:4179/')) {
        externalRequests.push(url);
      }
    }
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    pending.set(++id, { resolve: res, reject: rej });
    ws.send(JSON.stringify({ id, method, params }));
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
      await sleep(150);
    }
    throw new Error(`Timeout waiting for ${expr}`);
  };
  const upload = async (sel, files) => {
    const r = await send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(sel)})` });
    await send('DOM.setFileInputFiles', { objectId: r.result.objectId, files });
    await sleep(250);
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('DOM.enable');
  await send('Network.enable');

  await send('Page.navigate', { url: 'http://127.0.0.1:4179/' });
  await wait(`document.querySelector('.dv-bottom')`);

  // Open Tools tab (handle splash/permission screen if shown)
  await ev(`(() => {
    const allow = [...document.querySelectorAll('button')].find(b => /allow|continue|skip/i.test(b.textContent));
    if (document.querySelector('.dv-permission') && allow) allow.click();
  })()`);
  await sleep(300);

  await ev(`(() => {
    const btn = [...document.querySelectorAll('.dv-bottom button')].find(b => /tools/i.test(b.textContent));
    if (!btn) throw new Error('Tools tab not found');
    btn.click();
  })()`);
  await wait(`document.querySelector('.dv-tools-screen')`);

  // Open Image to Text (OCR) tool
  await ev(`(() => {
    const card = [...document.querySelectorAll('.dv-tool-card-main')].find(b => b.textContent.includes('Image to Text (OCR)'));
    if (!card) throw new Error('Image to Text (OCR) tool card not found');
    card.click();
  })()`);
  await wait(`document.querySelector('.dv-ocr-tool')`);

  // Verify primary controls exist (and camera capture / Take Photo is removed)
  const buttons = await ev(`[...document.querySelectorAll('.dv-ocr-tool button')].map(b => b.textContent.trim()).filter(Boolean)`);
  for (const label of ['Upload Image', 'From My Files']) {
    if (!buttons.some((b) => b.includes(label))) throw new Error(`Missing button: ${label}`);
  }
  if (buttons.some((b) => /take photo|retake|camera/i.test(b))) {
    throw new Error(`Camera button should be removed from OCR tool: ${buttons.join(', ')}`);
  }
  const hasCaptureInput = await ev(`Boolean(document.querySelector('.dv-ocr-tool input[capture]'))`);
  if (hasCaptureInput) throw new Error('OCR tool should not include capture input');
  console.log('PASS: OCR tool UI opened with Upload Image & From My Files only (no Take Photo/camera)');

  // Test 1: English OCR in real browser WASM
  await upload('[data-testid="ocr-file-input"]', [engPng]);
  await wait(`document.querySelector('.dv-ocr-workspace')`);
  await ev(`(() => {
    const btn = [...document.querySelectorAll('.dv-ocr-controls button')].find(b => b.textContent.includes('Extract Text'));
    if (!btn) throw new Error('Extract Text button missing');
    btn.click();
  })()`);
  await wait(`document.querySelector('.dv-ocr-textarea')?.value?.trim().length > 0`, 45000);
  const engGot = await ev(`document.querySelector('.dv-ocr-textarea').value.trim()`);
  const engStats = await ev(`document.querySelector('.dv-ocr-stats')?.textContent || ''`);
  console.log(`PASS: English browser OCR -> "${engGot}" [${engStats}]`);
  if (!engGot.includes('DOCVIEWER OCR TEST 2026')) {
    throw new Error(`Unexpected English OCR result: ${engGot}`);
  }

  // Test Save .txt and Create PDF
  await ev(`(() => {
    const btn = [...document.querySelectorAll('.dv-ocr-export-row button')].find(b => b.textContent.includes('Save .txt'));
    btn.click();
  })()`);
  await wait(`document.querySelector('.dv-ocr-success')?.textContent?.includes('.txt')`);
  console.log('PASS: Save .txt saved to My Files');

  await ev(`(() => {
    const btn = [...document.querySelectorAll('.dv-ocr-export-row button')].find(b => b.textContent.includes('Create PDF'));
    btn.click();
  })()`);
  await wait(`document.querySelector('.dv-ocr-success')?.textContent?.includes('.pdf')`, 30000);
  console.log('PASS: Create PDF saved searchable PDF to My Files');

  // Test 2: Tamil OCR in real browser WASM
  await upload('[data-testid="ocr-file-input"]', [tamPng]);
  await sleep(250);
  await ev(`(() => {
    const sel = document.querySelector('.dv-ocr-controls select');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(sel, 'tam');
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await sleep(150);
  await ev(`(() => {
    const btn = [...document.querySelectorAll('.dv-ocr-controls button')].find(b => b.textContent.includes('Extract Text'));
    btn.click();
  })()`);
  await wait(`document.querySelector('.dv-ocr-textarea')?.value?.trim().length > 0`, 45000);
  const tamGot = await ev(`document.querySelector('.dv-ocr-textarea').value.trim()`);
  const tamStats = await ev(`document.querySelector('.dv-ocr-stats')?.textContent || ''`);
  console.log(`PASS: Tamil browser OCR -> "${tamGot}" [${tamStats}]`);
  if (!tamGot.includes('வணக்கம்')) {
    throw new Error(`Unexpected Tamil OCR result: ${tamGot}`);
  }

  if (externalRequests.length) {
    throw new Error(`External requests detected: ${externalRequests.join(', ')}`);
  }
  if (errors.length) {
    throw new Error(`JS exceptions detected: ${errors.join(' | ')}`);
  }
  console.log('ALL OCR BROWSER E2E CHECKS PASSED (0 external requests, 0 JS exceptions)');
} finally {
  try { ws?.close(); } catch {}
  try { chrome.kill(); } catch {}
  try { preview.kill(); } catch {}
}
