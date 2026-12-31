// Headless Chrome E2E verification of nested folders, Tamil names, adding device/existing files,
// breadcrumbs, search, delete-keeping-docs, ToolWorkbench destination selector, and IndexedDB persistence.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const out = resolve('test-results/folders');
mkdirSync(out, { recursive: true });
const sampleTxt = `${out}/lecture-notes.txt`;
writeFileSync(sampleTxt, 'DOCVIEWER nested folder E2E test content 2026.');

const chrome = spawn(
  process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=9361', `--user-data-dir=${out}/prof-${Date.now()}`, 'about:blank'],
  { stdio: 'ignore', windowsHide: true },
);
const preview = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--outDir', 'dist', '--host', '127.0.0.1', '--port', '4193', '--strictPort'],
  { stdio: 'ignore', windowsHide: true },
);

let wsConn;
const errors = [];
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch('http://127.0.0.1:4193/')).ok) break; } catch {} await sleep(150); }
  let page; for (let i = 0; i < 60 && !page; i++) { try { page = (await (await fetch('http://127.0.0.1:9361/json/list')).json()).find((x) => x.type === 'page'); } catch {} if (!page) await sleep(150); }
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
  const wait = async (x, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(`Boolean(${x})`)) return; await sleep(120); } throw new Error('Timeout: ' + x); };

  const setInputValue = async (sel, val) => {
    await ev(`(() => {
      const el = document.querySelector(${JSON.stringify(sel)});
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, ${JSON.stringify(val)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
  };

  await send('Page.enable'); await send('Runtime.enable'); await send('DOM.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: 'http://127.0.0.1:4193/' });
  await wait(`document.querySelector('.dv-permission') && !document.querySelector('.dv-splash')`);
  await ev(`document.querySelector('.dv-permission-close').click()`);
  await wait(`document.querySelectorAll('.dv-category').length > 0`);

  // 1. Open Folders category
  await ev(`[...document.querySelectorAll('.dv-category')].find(el => el.textContent.includes('Folders')).click()`);
  await wait(`document.querySelector('.dv-folder-new')`);
  console.log('PASS 1: Opened Folders view');

  // 2. Create root folder "College" with Blue swatch
  await ev(`document.querySelector('.dv-folder-new').click()`);
  await wait(`document.querySelector('.dv-sheet input')`);
  await setInputValue('.dv-sheet input', 'College');
  await ev(`document.querySelector('.dv-sheet [aria-label="Blue"]').click()`);
  await ev(`document.querySelector('.dv-sheet-footer .dv-primary').click()`);
  await wait(`document.querySelector('.dv-folder-fab') && document.querySelector('.dv-folder-breadcrumbs')?.textContent.includes('College')`);
  console.log('PASS 2: Created root folder "College" (Blue) and auto-opened');

  // 3. Create nested subfolder "Semester 1" inside College via floating + button
  await ev(`document.querySelector('.dv-folder-fab').click()`);
  await wait(`[...document.querySelectorAll('.dv-folder-action-btn')].some(b => b.textContent.includes('Create Subfolder'))`);
  await ev(`[...document.querySelectorAll('.dv-folder-action-btn')].find(b => b.textContent.includes('Create Subfolder')).click()`);
  await wait(`document.querySelector('.dv-sheet input')`);
  await setInputValue('.dv-sheet input', 'Semester 1');
  await ev(`document.querySelector('.dv-sheet-footer .dv-primary').click()`);
  await wait(`document.querySelector('.dv-folder-breadcrumbs')?.textContent.includes('Semester 1')`);
  const crumbText = await ev(`document.querySelector('.dv-folder-breadcrumbs').innerText.replace(/\\s+/g, ' ').trim()`);
  if (!crumbText.includes('College') || !crumbText.includes('Semester 1')) throw new Error('Breadcrumb mismatch: ' + crumbText);
  console.log('PASS 3: Created nested subfolder & breadcrumbs =', crumbText);

  // 4. Add file from device straight into "Semester 1"
  const inputObj = await send('Runtime.evaluate', { expression: `document.querySelector('[data-testid="folder-device-files"]')` });
  await send('DOM.setFileInputFiles', { objectId: inputObj.result.objectId, files: [sampleTxt] });
  await wait(`document.querySelector('.dv-file-row') && document.body.innerText.includes('lecture-notes.txt')`);
  console.log('PASS 4: Added device file directly into nested subfolder');

  // 5. Navigate back to root via breadcrumb and create Tamil folder
  await ev(`[...document.querySelectorAll('.dv-crumb')].find(b => b.textContent.trim() === 'Folders').click()`);
  await wait(`document.querySelector('.dv-folder-new')`);
  await ev(`document.querySelector('.dv-folder-new').click()`);
  await wait(`document.querySelector('.dv-sheet input')`);
  await setInputValue('.dv-sheet input', 'தமிழ் ஆவணங்கள்');
  await ev(`document.querySelector('.dv-sheet-footer .dv-primary').click()`);
  await wait(`document.querySelector('.dv-folder-breadcrumbs')?.textContent.includes('தமிழ் ஆவணங்கள்')`);
  console.log('PASS 5: Created Tamil Unicode folder "தமிழ் ஆவணங்கள்"');

  // 6. Add existing DOCVIEWER file into Tamil folder via + picker
  await ev(`document.querySelector('.dv-folder-fab').click()`);
  await wait(`[...document.querySelectorAll('.dv-folder-action-btn')].some(b => b.textContent.includes('Add Existing'))`);
  await ev(`[...document.querySelectorAll('.dv-folder-action-btn')].find(b => b.textContent.includes('Add Existing')).click()`);
  await wait(`document.querySelectorAll('.dv-existing-item').length > 0`);
  await ev(`([...document.querySelectorAll('.dv-existing-item')].find(el => !el.textContent.includes('lecture-notes.txt')) || document.querySelector('.dv-existing-item')).click()`);
  await ev(`document.querySelector('.dv-sheet-footer .dv-primary').click()`);
  await wait(`document.querySelectorAll('.dv-file-row').length >= 1`);
  console.log('PASS 6: Moved existing DOCVIEWER file into Tamil folder');

  // 7. Go back to root, test search across nested folders ("Semester")
  await ev(`[...document.querySelectorAll('.dv-crumb')].find(b => b.textContent.trim() === 'Folders').click()`);
  await wait(`document.querySelectorAll('.dv-folder-row').length === 2`);
  const collegeRowText = await ev(`[...document.querySelectorAll('.dv-folder-row')].find(r => r.textContent.includes('College')).innerText.replace(/\\s+/g, ' ').trim()`);
  if (!collegeRowText.includes('1 folder') || !collegeRowText.includes('1 file')) {
    throw new Error('Expected College recursive stats (1 folder, 1 file), got: ' + collegeRowText);
  }
  console.log('PASS 6b: Recursive folder stats verified:', collegeRowText);
  await setInputValue('.dv-searchbar input', 'Semester');
  await sleep(180);
  const searchRows = await ev(`[...document.querySelectorAll('.dv-folder-row')].map(r => r.innerText.replace(/\\s+/g, ' ').trim())`);
  if (!searchRows.some((r) => r.includes('Semester 1') && r.includes('College'))) {
    throw new Error('Nested search failed: ' + JSON.stringify(searchRows));
  }
  console.log('PASS 7: Cross-level folder search found:', searchRows[0]);
  await setInputValue('.dv-searchbar input', '');
  await sleep(150);

  // 8. Reload and verify IndexedDB persistence
  await send('Page.reload', { ignoreCache: false });
  await wait(`document.querySelectorAll('.dv-category').length > 0`);
  await ev(`[...document.querySelectorAll('.dv-category')].find(el => el.textContent.includes('Folders')).click()`);
  await wait(`document.querySelectorAll('.dv-folder-row').length === 2`);
  const persistedNames = await ev(`[...document.querySelectorAll('.dv-folder-row strong')].map(e => e.textContent)`);
  if (!persistedNames.includes('College') || !persistedNames.includes('தமிழ் ஆவணங்கள்')) {
    throw new Error('Folders did not persist after reload: ' + JSON.stringify(persistedNames));
  }
  console.log('PASS 8: Folders & Tamil name persisted across reload:', JSON.stringify(persistedNames));

  // 9. Delete "College" keeping documents -> lecture-notes.txt returns to Library Root
  await ev(`document.querySelector('[aria-label="More actions for folder College"]').click()`);
  await wait(`[...document.querySelectorAll('.dv-folder-action-btn')].some(b => b.textContent.includes('Delete Folder'))`);
  await ev(`[...document.querySelectorAll('.dv-folder-action-btn')].find(b => b.textContent.includes('Delete Folder')).click()`);
  await wait(`document.querySelector('.dv-delete-choice-group')`);
  await ev(`document.querySelector('.dv-sheet-footer .dv-primary').click()`);
  await wait(`document.querySelectorAll('.dv-folder-row').length === 1 && document.body.innerText.includes('lecture-notes.txt')`);
  console.log('PASS 9: Safe delete removed College + Semester 1 and kept lecture-notes.txt at Library Root');

  // 10. Delete folder choosing "Move documents to Recycle Bin" + Undo
  await ev(`document.querySelector('[aria-label="More actions for folder தமிழ் ஆவணங்கள்"]').click()`);
  await wait(`[...document.querySelectorAll('.dv-folder-action-btn')].some(b => b.textContent.includes('Delete Folder'))`);
  await ev(`[...document.querySelectorAll('.dv-folder-action-btn')].find(b => b.textContent.includes('Delete Folder')).click()`);
  await wait(`document.querySelector('.dv-delete-choice-group')`);
  await ev(`[...document.querySelectorAll('.dv-delete-choice-group .dv-choice')].find(b => b.textContent.includes('Recycle Bin')).click()`);
  await ev(`document.querySelector('.dv-sheet-footer .dv-primary').click()`);
  await wait(`document.querySelectorAll('.dv-folder-row').length === 0 && document.querySelector('.dv-toast-action')`);
  await ev(`document.querySelector('.dv-toast-action').click()`);
  await wait(`document.body.innerText.includes('Welcome to DOCVIEWER.pdf') || document.querySelectorAll('.dv-file-row').length >= 2`);
  console.log('PASS 10: Delete folder -> Recycle Bin + Undo restored documents cleanly');

  // 11. Verify ToolWorkbench "Save to folder" selector (default mode = Preserve Original Layout)
  await ev(`document.querySelector('.dv-folder-new').click()`);
  await wait(`document.querySelector('.dv-sheet input')`);
  await setInputValue('.dv-sheet input', 'Converted Output');
  await ev(`document.querySelector('.dv-sheet-footer .dv-primary').click()`);
  await wait(`document.querySelector('.dv-folder-breadcrumbs')?.textContent.includes('Converted Output')`);
  await ev(`[...document.querySelectorAll('.dv-bottom button')].find(b => b.textContent.includes('Tools')).click()`);
  await wait(`[...document.querySelectorAll('.dv-tool-card-main')].some(b => b.textContent.includes('PDF to Word'))`);
  await ev(`[...document.querySelectorAll('.dv-tool-card-main')].find(b => b.textContent.includes('PDF to Word')).click()`);
  await wait(`document.querySelector('.dv-workbench')`);
  // Select a real PDF via file input so we test PDF to Word's exact Save-to-folder & Preserve Original Layout default
  const pdfInputObj = await send('Runtime.evaluate', { expression: `document.querySelector('[data-testid="tool-files"]')` });
  await send('DOM.setFileInputFiles', { objectId: pdfInputObj.result.objectId, files: [resolve('test-results/audit/word_rich.pdf')] });
  await wait(`document.querySelector('[aria-label="Save to folder"]')`);
  const folderOpts = await ev(`[...document.querySelector('[aria-label="Save to folder"]').options].map(o => o.text)`);
  if (!folderOpts.includes('Converted Output')) throw new Error('Save to folder missing Converted Output: ' + JSON.stringify(folderOpts));
  const defaultWordMode = await ev(`[...document.querySelectorAll('.dv-workbench select')].find(s => [...s.options].some(o => o.value === 'layout'))?.value`);
  if (defaultWordMode !== 'layout') throw new Error('Expected default wordMode=layout, got: ' + defaultWordMode);
  console.log('PASS 11: ToolWorkbench Save-to-folder & Preserve Original Layout default verified:', JSON.stringify(folderOpts));

  if (errors.length) {
    throw new Error('Console/page exceptions: ' + errors.join(' | '));
  }
  console.log('ALL FOLDER E2E CHECKS PASSED');
} finally {
  try { wsConn?.close(); } catch {}
  try { chrome.kill(); } catch {}
  try { preview.kill(); } catch {}
}
