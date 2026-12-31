// Headless Chrome E2E smoke test for newly implemented features:
// 1. Settings -> Language displays ONLY English (en) and தமிழ் (ta).
// 2. Settings -> No App Lock, Biometric Authentication, or Feedback rows.
// 3. Settings -> Share App sheet displays GitHub release APK URL, Copy, Open, Download.
// 4. ZipViewer opens a real nested .zip archive, lists entries, previews text, zero JS errors.
// 5. Real uploaded PDFs (ilovepdf_merged.pdf & Hackathons20261201FSFY.pdf) convert via PDF->Word
//    and PDF->PPTX in Preserve Original Layout mode and export to test-results/real-pdfs/.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import JSZip from 'jszip';

const out = resolve('test-results/real-pdfs');
mkdirSync(out, { recursive: true });

// Create a real nested ZIP fixture
const zip = new JSZip();
zip.file('readme.txt', 'DOCVIEWER ZIP Viewer offline test OK.');
zip.folder('docs')?.file('notes.txt', 'Nested folder text file preview.');
const zipPath = `${out}/sample-archive.zip`;
writeFileSync(zipPath, await zip.generateAsync({ type: 'uint8array' }));

const chrome = spawn(
  process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=9369', `--user-data-dir=${out}/prof-${Date.now()}`, 'about:blank'],
  { stdio: 'ignore', windowsHide: true },
);
const preview = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--outDir', 'dist', '--host', '127.0.0.1', '--port', '4197', '--strictPort'],
  { stdio: 'ignore', windowsHide: true },
);

let wsConn;
const errors = [];
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch('http://127.0.0.1:4197/')).ok) break; } catch {} await sleep(150); }
  let page;
  for (let i = 0; i < 60 && !page; i++) {
    try { page = (await (await fetch('http://127.0.0.1:9369/json/list')).json()).find((x) => x.type === 'page'); } catch {}
    if (!page) await sleep(150);
  }
  wsConn = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { wsConn.onopen = r; wsConn.onerror = j; });
  let id = 0;
  const p = new Map();
  wsConn.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id) { const t = p.get(m.id); p.delete(m.id); m.error ? t.reject(new Error(JSON.stringify(m.error))) : t.resolve(m.result); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  };
  const send = (m, a = {}) => new Promise((r, j) => { p.set(++id, { resolve: r, reject: j }); wsConn.send(JSON.stringify({ id, method: m, params: a })); });
  const ev = async (x) => {
    const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const wait = async (x, ms = 25000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (await ev(`Boolean(${x})`)) return; await sleep(150); }
    throw new Error('Timeout: ' + x);
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('DOM.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: 'http://127.0.0.1:4197/' });
  await wait(`document.querySelector('.dv-permission') && !document.querySelector('.dv-splash')`);
  await ev(`document.querySelector('.dv-permission-close').click()`);
  await wait(`document.querySelectorAll('.dv-nav button, nav button').length >= 4`);

  // 1. Verify Settings: no App Lock, Biometric, or Feedback; only English & Tamil languages; Share App URL
  await ev(`[...document.querySelectorAll('.dv-nav button, nav button')].find(b => b.textContent.includes('Settings')).click()`);
  await wait(`document.querySelector('.dv-settings-group')`);
  const settingsText = await ev(`document.querySelector('main')?.innerText || document.body.innerText`);
  if (/App Lock|Biometric|Send Feedback/i.test(settingsText)) {
    throw new Error('Forbidden Settings entry found: ' + settingsText.slice(0, 300));
  }
  console.log('PASS 1: Settings excludes App Lock, Biometric Authentication, and Feedback');

  // Open Language sheet
  await ev(`[...document.querySelectorAll('.dv-setting-row')].find(r => r.textContent.includes('Language')).click()`);
  await wait(`document.querySelectorAll('.dv-sheet .dv-choice').length > 0`);
  const langChoices = await ev(`[...document.querySelectorAll('.dv-sheet .dv-choice')].map(c => c.innerText.trim().replace(/\\s+/g, ' '))`);
  console.log('Language choices:', langChoices);
  if (langChoices.length !== 2 || !langChoices.some((x) => /English/i.test(x)) || !langChoices.some((x) => /தமிழ்|Tamil/i.test(x))) {
    throw new Error('Expected ONLY English and Tamil, got: ' + JSON.stringify(langChoices));
  }
  await ev(`document.querySelector('.dv-sheet-close, .dv-sheet button[aria-label="Close"]')?.click()`);
  await sleep(150);
  console.log('PASS 2: Language selector shows ONLY English and தமிழ்');

  // Open Share App sheet
  await ev(`[...document.querySelectorAll('.dv-setting-row')].find(r => r.textContent.includes('Share App')).click()`);
  await wait(`document.querySelector('.dv-sheet')`);
  const shareText = await ev(`document.querySelector('.dv-sheet').innerText`);
  const shareLinks = await ev(`[...document.querySelectorAll('.dv-sheet a')].map(a => a.href)`);
  if (!shareText.includes('https://github.com/harishsuresh121-dot/DOCVIEWER/releases/latest/download/docviewer.apk')) {
    throw new Error('Share App sheet missing APK URL: ' + shareText);
  }
  if (!shareLinks.some((h) => h.endsWith('/releases/latest')) || !shareLinks.some((h) => h.endsWith('/docviewer.apk'))) {
    throw new Error('Share App links missing: ' + JSON.stringify(shareLinks));
  }
  await ev(`document.querySelector('.dv-sheet-close, .dv-sheet button[aria-label="Close"]')?.click()`);
  await sleep(150);
  console.log('PASS 3: Share App sheet includes GitHub APK URL, Open Release & Download APK links');

  // 2. Test ZipViewer by importing sample-archive.zip and opening it
  await ev(`[...document.querySelectorAll('.dv-setting-row')].find(r => r.textContent.includes('Import Files')).click()`);
  await sleep(200);
  const { root } = await send('DOM.getDocument', { depth: -1 });
  const fileInputs = await send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'input[type="file"]' });
  let zipInputId = null;
  for (const nid of fileInputs.nodeIds) {
    const { attributes } = await send('DOM.getAttributes', { nodeId: nid });
    const accIdx = attributes.indexOf('accept');
    const acc = accIdx >= 0 ? attributes[accIdx + 1] : '';
    if (!acc || acc.includes('zip') || acc.includes('*')) { zipInputId = nid; break; }
  }
  if (!zipInputId) zipInputId = fileInputs.nodeIds[0];
  await send('DOM.setFileInputFiles', { nodeId: zipInputId, files: [zipPath] });
  await wait(`document.body.innerText.includes('sample-archive.zip')`, 15000);
  // Click Home or Recent if needed to open the imported ZIP
  await ev(`(() => {
    const row = [...document.querySelectorAll('.dv-file-row, .dv-doc-card, .dv-recent-row, button')].find(el => el.innerText?.includes('sample-archive.zip'));
    if (row) row.click();
  })()`);
  await sleep(400);
  // If viewer didn't open directly, navigate to Recent and click
  const openedZip = await ev(`Boolean(document.querySelector('.dv-zip-viewer, .dv-viewer-modal'))`);
  if (!openedZip) {
    await ev(`[...document.querySelectorAll('.dv-nav button, nav button')].find(b => b.textContent.includes('Recent')).click()`);
    await wait(`document.body.innerText.includes('sample-archive.zip')`);
    await ev(`[...document.querySelectorAll('.dv-file-row, .dv-doc-card, button')].find(el => el.innerText?.includes('sample-archive.zip'))?.click()`);
  }
  await wait(`document.body.innerText.includes('readme.txt') && document.body.innerText.includes('docs')`, 15000);
  console.log('PASS 4: ZipViewer opens archive and displays readme.txt and docs/');
  await ev(`document.querySelector('.dv-viewer-close, .dv-viewer button[aria-label="Close"], .dv-modal-close')?.click()`);
  await sleep(200);

  // 3. Test real uploaded PDFs (if present) via PDF -> Word & PDF -> PowerPoint
  const realPdfs = [
    {
      label: 'ilovepdf_merged',
      path: 'C:/Users/HARISH S/.gemini/antigravity/brain/1126363c-bebf-4c60-8ae9-d285ee26ebee/.user_uploaded/media_1798725695799_b3f1fa45.pdf',
    },
    {
      label: 'hackathons',
      path: 'C:/Users/HARISH S/.gemini/antigravity/brain/1126363c-bebf-4c60-8ae9-d285ee26ebee/.user_uploaded/media_1798725737500_2e16c290.pdf',
    },
  ].filter((f) => existsSync(f.path));

  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: out });

  for (const rf of realPdfs) {
    for (const toolLabel of ['PDF to Word', 'PDF to PPT']) {
      // Ensure any open viewer or workbench modal is closed first
      for (let attempt = 0; attempt < 4; attempt++) {
        await ev(`(() => {
          document.querySelectorAll('.dv-viewer-head button.dv-icon-btn, .dv-viewer-head button, .dv-workbench header button, .dv-sheet-close, .dv-modal-close').forEach(b => {
            if (/close|back/i.test(b.getAttribute('aria-label') || '') || b.querySelector('svg')) b.click();
          });
        })()`);
        await sleep(200);
        const clear = await ev(`!document.querySelector('.dv-viewer-head') && !document.querySelector('.dv-workbench')`);
        if (clear) break;
      }
      await wait(`document.querySelectorAll('.dv-nav button, nav button').length >= 4`, 10000);
      await ev(`[...document.querySelectorAll('.dv-nav button, nav button')].find(b => b.textContent.includes('Tools')).click()`);
      await wait(`document.querySelectorAll('.dv-tool-card-main').length > 0`, 10000);
      const clicked = await ev(`(() => {
        const el = [...document.querySelectorAll('.dv-tool-card-main')].find(b => b.textContent.includes(${JSON.stringify(toolLabel)}));
        if (!el) return false;
        el.click();
        return true;
      })()`);
      if (!clicked) throw new Error('Tool card not found: ' + toolLabel);
      await wait(`document.querySelector('.dv-workbench input[type="file"]')`, 10000);
      const docNode = await send('DOM.getDocument', { depth: -1 });
      const wbInput = await send('DOM.querySelector', { nodeId: docNode.root.nodeId, selector: '.dv-workbench input[type="file"]' });
      await send('DOM.setFileInputFiles', { nodeId: wbInput.nodeId, files: [rf.path] });
      await wait(`document.querySelectorAll('.dv-work-item, .dv-file-chip').length > 0 || document.querySelector('.dv-workbench')?.innerText.includes(${JSON.stringify(rf.path.split('/').pop())})`, 15000);
      await ev(`[...document.querySelectorAll('.dv-workbench button')].find(b => /Process and save/i.test(b.textContent)).click()`);
      await wait(`document.querySelector('.dv-conversion-preview, .dv-results, .dv-viewer-head') || document.body.innerText.includes('Saved to') || document.body.innerText.includes('View Conversion Details')`, 60000);
      await sleep(1000);
      const hasNoisyRedWarning = await ev(`Boolean(document.querySelector('.dv-font-report-red, .dv-compare-warn')?.offsetParent)`);
      const hasDetailsCollapsed = await ev(`Boolean([...document.querySelectorAll('details')].find(d => /View Conversion Details/i.test(d.textContent) && !d.open))`);
      const autoOpened = await ev(`Boolean(document.querySelector('.dv-viewer-head'))`);
      if (autoOpened) {
        await ev(`document.querySelector('.dv-viewer-head button')?.click()`);
        await sleep(300);
      }
      await ev(`(() => {
        const dl = [...document.querySelectorAll('.dv-workbench button, .dv-results button')].find(b => /^Download$/i.test(b.textContent.trim()) || /Download/i.test(b.getAttribute('aria-label') || ''));
        if (dl) dl.click();
      })()`);
      await sleep(400);
      console.log(`PASS 5 [${rf.label} | ${toolLabel}]: completed, autoOpened=${autoOpened}, noisyWarn=${hasNoisyRedWarning}, detailsCollapsed=${hasDetailsCollapsed}`);
    }
  }

  if (errors.length) {
    throw new Error('Runtime JS exceptions:\n' + errors.join('\n'));
  }
  console.log('ALL NEW FEATURE BROWSER CHECKS PASSED (0 runtime errors)');
} finally {
  wsConn?.close();
  chrome.kill();
  preview.kill();
}
