import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { PDFDocument } from 'pdf-lib';
import { Document, Packer, Paragraph } from 'docx';
import PptxGenJS from 'pptxgenjs';
import * as XLSX from 'xlsx';

const out = resolve('test-results/offline');
mkdirSync(out, { recursive: true });
const pdf = await PDFDocument.create(); pdf.addPage([300, 400]);
writeFileSync(`${out}/sample.pdf`, await pdf.save());
writeFileSync(`${out}/sample.docx`, await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph('Offline document')] }] })));
const deck = new PptxGenJS(); deck.addSlide().addText('Offline slide', { x: 1, y: 1, w: 5, h: 1 });
await deck.writeFile({ fileName: `${out}/sample.pptx` });
const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Offline sheet', 42]]), 'Local'); XLSX.writeFile(book, `${out}/sample.xlsx`);
writeFileSync(`${out}/sample.html`, '<h1>Offline HTML</h1><script>parent.location="https://example.com"</script>');
const chrome = spawn(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=9342', `--user-data-dir=${out}/profile-${Date.now()}`, 'about:blank'], { stdio: 'ignore', windowsHide: true });
const preview = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--outDir', process.env.DV_DIST || 'dist', '--host', '127.0.0.1', '--port', '4175', '--strictPort'], { stdio: 'ignore', windowsHide: true });
const checks = [], errors = [], external = [];
let ws;
try {
  let ready = false;
  for (let i = 0; i < 100 && !ready; i++) {
    try { ready = (await fetch('http://127.0.0.1:4175/')).ok; } catch {}
    if (!ready) await sleep(200);
  }
  if (!ready) throw Error('Preview server did not start');
  let page;
  for (let i = 0; i < 60 && !page; i++) {
    try { page = (await (await fetch('http://127.0.0.1:9342/json/list')).json()).find(x => x.type === 'page'); } catch {}
    if (!page) await sleep(200);
  }
  if (!page) throw Error('Chrome did not start');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0; const pending = new Map();
  ws.onmessage = e => {
    const message = JSON.parse(e.data);
    if (message.id) { const task = pending.get(message.id); pending.delete(message.id); message.error ? task?.reject(Error(JSON.stringify(message.error))) : task?.resolve(message.result); }
    if (message.method === 'Network.loadingFailed') console.log('NETWORK FAILED', JSON.stringify(message.params));
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    if (message.method === 'Network.requestWillBeSent' && /^https?:/.test(message.params.request.url) && !message.params.request.url.startsWith('http://127.0.0.1:4175/')) external.push(message.params.request.url);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => { pending.set(++id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  const wait = async (expression, timeout = 20000) => { const end = Date.now() + timeout; while (Date.now() < end) { if (await evaluate(expression)) return true; await sleep(150); } throw Error(`Timed out: ${expression}; body: ${await evaluate('document.body.innerText.slice(-1800)')}`); };
  const check = (name, ok) => { checks.push({ name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
  const click = async selector => { await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`); await sleep(200); };
  const byText = async (selector, text) => { await evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].find(e => e.textContent.trim() === ${JSON.stringify(text)}).click()`); await sleep(250); };
  const input = async (selector, value) => { await evaluate(`(() => { const e=document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)}); e.dispatchEvent(new Event('input',{bubbles:true})); })()`); await sleep(150); };
  const upload = async (selector, files) => { const r = await send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(selector)})` }); await send('DOM.setFileInputFiles', { objectId: r.result.objectId, files }); };
  const nav = async n => { await evaluate(`document.querySelectorAll('.dv-bottom button')[${n}].click()`); await sleep(250); };
  const records = () => evaluate(`new Promise((resolve,reject)=>{const r=indexedDB.open('docviewer-db');r.onsuccess=()=>{const db=r.result;const q=db.transaction('files').objectStore('files').getAll();q.onsuccess=async()=>{const rows=await Promise.all(q.result.map(async f=>({name:f.name,size:f.size,text:f.ext==='txt'?await f.blob.text():null})));db.close();resolve(rows)};q.onerror=()=>reject(q.error)}})`);
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable'); await send('DOM.enable');
  await send('Network.setBlockedURLs', { urls: ['https://*'] });
  await send('Page.navigate', { url: 'http://127.0.0.1:4175/' });
  await wait(`!!document.querySelector('.dv-permission') && !document.querySelector('.dv-splash')`);
  await click('.dv-permission-close');
  await evaluate('navigator.serviceWorker.ready.then(() => true)');
  await wait('!!navigator.serviceWorker.controller');
  const cached = await evaluate(`caches.keys().then(async keys => (await (await caches.open(keys.find(k=>k.startsWith('docviewer-')))).keys()).map(r=>r.url))`);
  check('All lazy tools and PDF support files are precached', cached.some(x=>x.includes('ToolWorkbench')) && cached.some(x=>x.includes('/pdfjs/cmaps/')) && cached.some(x=>x.includes('/pdfjs/wasm/')));
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await send('Page.reload'); await wait(`!!document.querySelector('.dv-category') && !document.querySelector('.dv-splash')`);
  check('App reloads with the network disabled', true);
  await nav(4);
  check('No fake rating control', await evaluate(`!document.querySelector('[aria-label="Rate DOCVIEWER"]')`));
  await byText('.dv-setting-row strong', 'Feedback');
  check('Feedback sheet opens with disabled send', await evaluate(`document.querySelector('.dv-sheet .dv-primary').disabled`));
  await input('.dv-message', 'My offline feedback');
  if (await evaluate(`document.querySelector('.dv-sheet .dv-primary').disabled`)) {
    // Placeholder .env: feedback setup is explained instead of silently failing.
    check('Unconfigured feedback explains that Supabase is not connected', (await evaluate(`document.querySelector('.dv-sheet .dv-fineprint')?.textContent || ''`)).includes('not connected yet'));
    await click('.dv-sheet-head > button');
  } else {
    await click('.dv-sheet .dv-primary');
    await wait(`!document.querySelector('.dv-sheet')`);
    check('Offline feedback is queued locally for later delivery', await evaluate(`JSON.parse(localStorage.getItem('docviewer-feedback-outbox')||'[]').some(x=>x.message==='My offline feedback')`));
  }
  check('Feedback no longer creates a local text note', !(await records()).some(f=>String(f.name).startsWith('Feedback note ')));
  await nav(0);
  await byText('.dv-quick-action', 'Create PDF');
  await wait(`!!document.querySelector('.dv-sheet input')`);
  await input('.dv-sheet input', 'Offline created'); await input('.dv-sheet textarea', 'Created without internet'); await click('.dv-sheet .dv-primary');
  await wait(`!!document.querySelector('canvas.dv-pdf-page')`);
  check('PDF creation and first-use PDF worker work offline', (await records()).some(f=>f.name==='Offline created.pdf' && f.size>0));
  await click('.dv-viewer-header button[aria-label="Close preview"]');
  await nav(3);
  for (const [label, files] of [['Merge PDF',['sample.pdf','sample.pdf']], ['Compress PDF',['sample.pdf']], ['Word to PDF',['sample.docx']], ['PPT to PDF',['sample.pptx']], ['PDF to Word',['sample.pdf']], ['PDF to Image',['sample.pdf']]]) {
    await byText('.dv-tool-card-main', label); await wait(`!!document.querySelector('.dv-workbench [data-testid="tool-files"]')`);
    await upload('.dv-workbench [data-testid="tool-files"]', files.map(f=>`${out}/${f}`));
    await wait(`!!document.querySelector('.dv-workbench footer .dv-primary') && !document.querySelector('.dv-workbench footer .dv-primary').disabled`);
    if (label === 'Compress PDF') await evaluate(`(() => { const s=document.querySelector('.dv-workbench select'); s.value='lossless'; s.dispatchEvent(new Event('change',{bubbles:true})); })()`);
    await click('.dv-workbench footer .dv-primary');
    await wait(`!!document.querySelector('.dv-work-results') || !!document.querySelector('.dv-tool-error')`, 60000);
    check(`${label} works on first use offline`, await evaluate(`!!document.querySelector('.dv-work-results') && !document.querySelector('.dv-tool-error')`));
    const toolError=await evaluate(`document.querySelector('.dv-tool-error')?.textContent`); if(toolError)console.log('TOOL ERROR',toolError);
    await click('.dv-workbench header button');
  }
  for (const [name, selector] of [['sample.docx','.dv-office-frame'], ['sample.pptx','.pptx-preview-slide-wrapper'], ['sample.xlsx','.dv-sheet-preview table'], ['sample.html','iframe.dv-doc-preview']]) {
    await upload('.dv-app > input[type=file]', [`${out}/${name}`]);
    await wait(`!!document.querySelector(${JSON.stringify(selector)})`);
    check(`${name} preview opens offline`, true);
    await click('.dv-viewer-header button[aria-label="Close preview"]');
  }
  for (const [width,height] of [[360,800],[390,844],[768,1024],[1024,768]]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
    for (let tab=0;tab<5;tab++) { if (tab===2) continue; await nav(tab); check(`Layout ${width}x${height} tab ${tab}`, await evaluate('document.documentElement.scrollWidth <= innerWidth')); }
  }
  check('No external requests', external.length===0);
  check('No JavaScript exceptions', errors.length===0);
  const report={checks,errors,external}; writeFileSync(`${out}/report.json`,JSON.stringify(report,null,2));
  if(checks.some(c=>!c.ok)) process.exitCode=1;
} catch(error) { console.error(error); writeFileSync(`${out}/report.json`,JSON.stringify({checks,errors,external,fatal:error.message},null,2)); process.exitCode=1; }
finally { ws?.close(); chrome.kill(); preview.kill(); }

