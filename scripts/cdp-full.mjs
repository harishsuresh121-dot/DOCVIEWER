import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { PDFDocument, StandardFonts } from 'pdf-lib';

const OUT = 'C:/Users/HARISH S/AppData/Local/Temp/opencode/dv';
const SAMPLES = `${OUT}/samples`;
const URL = 'http://127.0.0.1:4173/';
const PORT = process.env.DV_SAMPLE_BASE ? 9341 : 9340;
const PROFILE = `${OUT}/cdp-profile-${PORT}`;
rmSync(PROFILE, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const chrome = spawn(
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`, '--window-size=390,844', 'about:blank'],
  { stdio: 'ignore' },
);

async function getTarget() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((item) => item.type === 'page');
      if (page) return page;
    } catch {}
    await sleep(250);
  }
  throw new Error('Chrome did not start');
}

let chromeProcess = chrome;
try {
  const target = await getTarget();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      errors.push('EXC: ' + msg.params.exceptionDetails.text + ' ' + (msg.params.exceptionDetails.exception?.description || ''));
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      errors.push('CONSOLE: ' + msg.params.args.map((a) => a.value || a.description).join(' '));
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const requestId = ++id;
    pending.set(requestId, { resolve, reject });
    ws.send(JSON.stringify({ id: requestId, method, params }));
  });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('DOM.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true, screenWidth: 390, screenHeight: 844 });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true });
  try {
    await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: `${OUT}/downloads` });
  } catch {}

  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.text + ' ' + (result.exceptionDetails.exception?.description || ''));
    }
    return result.result.value;
  };
  const shot = async (name) => {
    const { data } = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    writeFileSync(`${OUT}/${name}.png`, Buffer.from(data, 'base64'));
  };
  const waitFor = async (expression, timeout = 6000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      try {
        if (await evaluate(expression)) return true;
      } catch {}
      await sleep(120);
    }
    return false;
  };
  const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
  const click = (sel) => evaluate(`(() => { const el = ${q(sel)}; if (!el) return false; el.click(); return true; })()`);
  const clickByText = (containerSel, innerSel, text) =>
    evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(containerSel)})].find(b => b.querySelector(${JSON.stringify(innerSel)})?.textContent.trim() === ${JSON.stringify(text)}); if (!el) return false; el.click(); return true; })()`);
  const clickTool = (label) => clickByText('.dv-tool', '.dv-tool-label', label);
  const clickWorkLibrary = () => evaluate(`(() => { const b = [...document.querySelectorAll('.dv-workbench .dv-work-row button')].find(x => x.textContent.trim() === 'My files'); if (!b) return false; b.click(); return true; })()`);
  const clickCategory = (label) => clickByText('.dv-category', 'strong', label);
  const clickSetting = (label) => clickByText('.dv-setting-row', 'strong', label);
  const nav = (index) => evaluate(`document.querySelectorAll('.dv-bottom button')[${index}].click()`);
  const upload = async (selector, files) => {
    const res = await send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(selector)})` });
    if (!res.result.objectId) throw new Error('input not found: ' + selector);
    await send('DOM.setFileInputFiles', { files, objectId: res.result.objectId });
  };
  const setValue = (selector, value) => evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  const text = (sel) => evaluate(`(${q(sel)})?.textContent?.trim() ?? ''`);
  const sheetTitle = () => text('.dv-sheet-head h2');
  const inspectPdf = (name) => evaluate(`(async () => {
    const { loadFiles } = await import('/src/docviewer/store.js');
    const { openPdf, renderPage } = await import('/src/docviewer/pdfRender.js');
    const record = (await loadFiles()).find((file) => file.name === ${JSON.stringify(name)});
    if (!record) return null;
    const pdf = await openPdf(record.blob);
    try {
      const { canvas } = await renderPage(pdf, 1, 0.35);
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      let nonWhite = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] < 245 || pixels[i + 1] < 245 || pixels[i + 2] < 245) nonWhite++;
      }
      canvas.width = canvas.height = 0;
      return { pages: pdf.numPages, nonWhite };
    } finally {
      await pdf.destroy();
    }
  })()`);
  const inspectWordImages = (name) => evaluate(`(async () => {
    const { loadFiles } = await import('/src/docviewer/store.js');
    const { default: JSZip } = await import('/node_modules/.vite/deps/jszip.js');
    const record = (await loadFiles()).find((file) => file.name === ${JSON.stringify(name)});
    if (!record) return null;
    const zip = await JSZip.loadAsync(record.blob);
    const media = Object.keys(zip.files).filter((path) => path.startsWith('word/media/'));
    const documentXml = await zip.file('word/document.xml')?.async('string');
    return { media: media.length, documentXml: Boolean(documentXml) };
  })()`);
  const closeSheet = () => click('.dv-sheet-head > button[aria-label="Close"]');
  const inspectPdfPages = (name, pageNumbers) => evaluate(`(async () => {
    const { loadFiles } = await import('/src/docviewer/store.js');
    const { openPdf, renderPage } = await import('/src/docviewer/pdfRender.js');
    const record = (await loadFiles()).find((file) => file.name === ${JSON.stringify(name)});
    if (!record) return null;
    const pdf = await openPdf(record.blob);
    try {
      const out = { pages: pdf.numPages, rotations: {}, nonWhite: {} };
      for (let n = 1; n <= pdf.numPages; n += 1) out.rotations[n] = (await pdf.getPage(n)).rotate;
      for (const n of ${JSON.stringify(pageNumbers)}) {
        if (n > pdf.numPages) continue;
        const { canvas } = await renderPage(pdf, n, 0.5);
        const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        let count = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] < 245 || pixels[i + 1] < 245 || pixels[i + 2] < 245) count += 1;
        }
        canvas.width = 0;
        canvas.height = 0;
        out.nonWhite[n] = count;
      }
      return out;
    } finally {
      await pdf.destroy();
    }
  })()`);
  const pdfText = (name) => evaluate(`(async () => {
    const { loadFiles } = await import('/src/docviewer/store.js');
    const { openPdf } = await import('/src/docviewer/pdfRender.js');
    const record = (await loadFiles()).find((file) => file.name === ${JSON.stringify(name)});
    if (!record) return null;
    const pdf = await openPdf(record.blob);
    try {
      let out = '';
      for (let n = 1; n <= pdf.numPages; n += 1) {
        const page = await pdf.getPage(n);
        const content = await page.getTextContent();
        out += content.items.map((item) => item.str).join(' ') + '\\n';
      }
      return out;
    } finally {
      await pdf.destroy();
    }
  })()`);
  const dragOn = async (selector, x1, y1, x2, y2, tapOnly = false) => {
    const rect = await evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'center' });
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    })()`);
    if (!rect || rect.width < 20 || rect.height < 20) return false;
    const px = rect.left + rect.width * x1;
    const py = rect.top + rect.height * y1;
    const tx = rect.left + rect.width * x2;
    const ty = rect.top + rect.height * y2;
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px, y: py });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: px, y: py, button: 'left', buttons: 1, clickCount: 1 });
    if (!tapOnly) {
      for (let i = 1; i <= 4; i += 1) {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px + ((tx - px) * i) / 4, y: py + ((ty - py) * i) / 4, button: 'left', buttons: 1 });
        await sleep(30);
      }
    }
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: tapOnly ? px : tx, y: tapOnly ? py : ty, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(220);
    return true;
  };
  const setSort = (value) => evaluate(`(() => {
    const select = document.querySelector('.dv-sort select');
    if (!select) return false;
    select.value = ${JSON.stringify(value)};
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  const closeViewer = async () => {
    await click('.dv-viewer-header button[aria-label="Close preview"]');
    await waitFor(`!document.querySelector('.dv-viewer')`, 3000);
    await sleep(250);
  };
  const openRecentFile = async (name) => {
    const ok = await evaluate(`(() => {
      const row = [...document.querySelectorAll('.dv-file-row')].find(r => r.querySelector('strong')?.textContent === ${JSON.stringify(name)});
      if (!row) return false;
      row.querySelector('.dv-file-open').click();
      return true;
    })()`);
    await sleep(500);
    return ok;
  };
  const results = [];
  const check = (name, ok, detail = '') => {
    results.push({ name, ok: Boolean(ok), detail: typeof detail === 'string' ? detail : JSON.stringify(detail) });
  };
  const logs = [];

  // ---------- A. Onboarding & Home ----------
  await send('Page.navigate', { url: URL });
  await waitFor(`!!document.querySelector('.dv-splash')`, 3000);
  check('First-launch DOCVIEWER splash shown', (await text('.dv-splash-brand')) === 'DOCVIEWER');
  check('Splash uses the default DOCVIEWER classic logo', await evaluate(`document.querySelector('.dv-splash-image')?.getAttribute('src') === '/logos/docviewer-logo-6.png'`));
  check('Splash uses animated dots instead of a loading bar', await evaluate(`(() => {
    const loader = document.querySelector('.dv-splash-loader');
    return loader?.children.length === 3
      && getComputedStyle(loader.children[0]).animationName === 'dv-splash-dot'
      && !document.querySelector('.dv-splash-progress');
  })()`));
  await waitFor(`!document.querySelector('.dv-splash')`, 4000);
  check('Permission screen shown after 2s splash', await evaluate(`!!document.querySelector('.dv-permission')`));
  check('Permission heading + Allow', (await text('.dv-permission-copy h1')) === 'Your files stay on your device' && (await text('.dv-allow')) === 'Choose files');
  check('Permission phone mockup + callout', await evaluate(`!!document.querySelector('.dv-phone') && !!document.querySelector('.dv-permission-callout')`));
  await shot('full-01-permission');
  await click('.dv-permission-close');
  await waitFor(`document.querySelectorAll('.dv-file-row').length >= 0 && document.querySelector('.dv-category')`, 5000);
  const seeded = await waitFor(`[...document.querySelectorAll('.dv-category')].find(c => c.querySelector('strong')?.textContent === 'All')?.querySelector('small')?.textContent === '2'`, 8000);
  check('Seeded sample files appear on home (All=2)', seeded, await text('.dv-brand'));
  check('Brand text DOCVIEWER', (await text('.dv-brand')) === 'DOCVIEWER');
  check('Home uses the default DOCVIEWER classic logo', await evaluate(`document.querySelector('.dv-brand img')?.getAttribute('src') === '/logos/docviewer-logo-6.png'`));
  check('8 category cards', (await evaluate(`document.querySelectorAll('.dv-category').length`)) === 8);
  check('8 create tools', (await evaluate(`document.querySelectorAll('.dv-tools')[0].querySelectorAll('.dv-tool').length`)) === 8);
  check('9 edit tools', (await evaluate(`document.querySelectorAll('.dv-tools')[1].querySelectorAll('.dv-tool').length`)) === 9);
  check('Feedback footer link', (await text('.dv-feedback')).includes('Feedback notes'));
  check('Bottom nav has 3 tabs', (await evaluate(`document.querySelectorAll('.dv-bottom button').length`)) === 3);
  check('Banner visible with Set button', (await text('.dv-banner-set')) === 'Set');
  await shot('full-02-home-fresh');

  await click('.dv-banner-set');
  await sleep(350);
  check('Banner Set opens Default reader sheet', (await sheetTitle()) === 'Default reader');
  await closeSheet();
  await sleep(250);
  await click('.dv-banner-close');
  await sleep(300);
  check('Banner dismisses', await evaluate(`!document.querySelector('.dv-banner')`));

  // Reload persistence
  await send('Page.reload');
  await sleep(500);
  check('Returning user sees launch splash without repeating permission', await evaluate(`!!document.querySelector('.dv-splash') && !document.querySelector('.dv-permission')`));
  await waitFor(`!document.querySelector('.dv-splash') && !document.querySelector('.dv-permission')`, 4000);
  check('Banner stays dismissed after reload', await evaluate(`!document.querySelector('.dv-banner')`));
  check('Files persist after reload (All=2)', await waitFor(`[...document.querySelectorAll('.dv-category')].find(c => c.querySelector('strong')?.textContent === 'All')?.querySelector('small')?.textContent === '2'`, 5500));

  // ---------- B. Categories, favorites, search ----------
  if (process.env.DV_SAMPLE_BASE) {
    const base = process.env.DV_SAMPLE_BASE;
    await upload('input[type=file][multiple]:not([accept="image/*"])', [base+'.pdf',base+'.docx']);
    await waitFor(`!!document.querySelector('.dv-viewer')`);
    const metrics = await evaluate(`(async()=>{
      const {loadFiles}=await import('/src/docviewer/store.js');
      const {pdfToWord,openPdf,renderPage,pdfImages}=await import('/src/docviewer/pdfRender.js');
      const {officeToPdf}=await import('/src/docviewer/officeConvert.js');
      const files=await loadFiles();
      const original=files.find(f=>f.name===${JSON.stringify(base.split('/').pop()+'.pdf')}).blob;
      const word=files.find(f=>f.ext==='docx');
      const exact=await pdfToWord(original);
      const convert=blob=>officeToPdf(new File([blob],'sample.docx'));
      const restored=await convert(exact);
      const framed=await convert(word.blob);
      window.sampleOutputs = [exact,restored,framed];
      const pages=await Promise.all([original,restored,framed].map(async blob=>{
        const pdf=await openPdf(blob);
        const {canvas,width,height}=await renderPage(pdf,1,1);
        const rgba=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
        let left=canvas.width,top=canvas.height,bottom=0;
        for(let i=0;i<rgba.length;i+=4)if(rgba[i]<200){
          left=Math.min(left,(i/4)%canvas.width);
          top=Math.min(top,Math.floor(i/4/canvas.width));
          bottom=Math.max(bottom,Math.floor(i/4/canvas.width));
        }
        const count=pdf.numPages;
        await pdf.destroy();
        return {width,height,count,left,top,bottom,rgba};
      }));
      const [a,b]=pages;
      let delta=0;
      for(let i=0;i<a.rgba.length;i++)delta+=Math.abs(a.rgba[i]-b.rgba[i]);
      const jpg=await pdfImages(new File([original],'sample.pdf'),undefined,'jpg');
      return {pages:pages.map(({rgba,...other})=>other),difference:delta/a.rgba.length,jpeg:jpg[0].blob.type};
    })()`);
    console.log(JSON.stringify(metrics));
    const [a,b,c] = metrics.pages;
    if (!(metrics.difference < 5 && a.count === b.count && c.left > 20 && c.bottom > 750 && metrics.jpeg === 'image/jpeg')) throw Error('Layout check failed');
    for (const [index,name] of ['layout.docx','roundtrip.pdf','frames.pdf'].entries()) {
      const encoded = await evaluate(`new Promise(resolve => {
        const reader = new FileReader(); reader.onload=()=>resolve(reader.result.split(',')[1]);
        reader.readAsDataURL(window.sampleOutputs[${index}]);
      })`);
      writeFileSync(`${OUT}/${name}`,Buffer.from(encoded,'base64'));
    }
    ws.close();
  } else {
  await clickCategory('PDF');
  await sleep(450);
  check('PDF category filters list', (await text('.dv-list-title h1')) === 'PDF' && (await evaluate(`document.querySelectorAll('.dv-file-row').length`)) === 1, await text('.dv-list-title'));
  check('PDF row is the welcome PDF', (await text('.dv-file-row strong')) === 'Welcome to DOCVIEWER.pdf');
  await shot('full-03-category-pdf');
  await click('.dv-file-row button[aria-label*="favorite" i]');
  await sleep(350);
  check('Star toggles on row', await evaluate(`!!document.querySelector('.dv-file-row .dv-row-action.is-starred')`));
  await nav(0);
  await sleep(350);
  const favCount = await evaluate(`[...document.querySelectorAll('.dv-category')].find(c => c.querySelector('strong')?.textContent === 'Favorites')?.querySelector('small')?.textContent`);
  check('Home Favorites count = 1', favCount === '1', String(favCount));
  await clickCategory('Favorites');
  await sleep(400);
  check('Favorites category shows starred file', (await text('.dv-list-title h1')) === 'Favorites' && (await evaluate(`document.querySelectorAll('.dv-file-row').length`)) === 1);
  await click('.dv-file-row button[aria-label*="favorite" i]');
  await sleep(350);
  check('Unstar removes file from Favorites view', (await evaluate(`document.querySelectorAll('.dv-file-row').length`)) === 0 && (await text('.dv-empty h3')) === 'Nothing here yet');
  await click('.dv-empty button');
  await nav(0);
  await sleep(300);
  await click('button[aria-label="Search files"]');
  await sleep(400);
  check('Header search opens search on Recent', await evaluate(`!!document.querySelector('.dv-searchbar input') && !!document.querySelector('.dv-bottom button.current')`));
  await setValue('.dv-searchbar input', 'Getting');
  await sleep(350);
  check('Search filters to 1 file', (await evaluate(`document.querySelectorAll('.dv-file-row').length`)) === 1 && (await text('.dv-file-row strong')) === 'Getting started.txt');
  await setValue('.dv-searchbar input', 'zzzz');
  await sleep(350);
  check('Search empty state', (await text('.dv-empty h3')) === 'No matching files');
  await shot('full-04-search-empty');
  await setValue('.dv-searchbar input', '');
  await sleep(300);
  await click('.dv-searchbar button[aria-label="Close search"]');
  await sleep(300);
  check('Closing search restores list', (await evaluate(`document.querySelectorAll('.dv-file-row').length`)) === 2);

  // TXT preview
  check('Open txt file', await openRecentFile('Getting started.txt'));
  await waitFor(`document.querySelector('.dv-text-preview')?.textContent.includes('DOCVIEWER quick start')`, 3000);
  check('TXT preview renders text', (await text('.dv-text-preview')).includes('DOCVIEWER quick start'));
  await click('.dv-viewer-header button[aria-label="Favorite"]');
  await sleep(250);
  check('Viewer star toggles', await evaluate(`!!document.querySelector('.dv-viewer-header button.is-starred')`));
  await closeViewer();
  // unstar again
  await click('.dv-file-row button[aria-label*="favorite" i]');
  await sleep(300);

  // ---------- C. Tools ----------
  await nav(0);
  await sleep(350);
  await clickTool('Create PDF');
  await sleep(350);
  check('Create PDF sheet opens', (await sheetTitle()) === 'Create PDF');
  check('Create disabled when empty', await evaluate(`document.querySelector('.dv-sheet .dv-primary').disabled`));
  await setValue('.dv-sheet input', 'Quarterly plan');
  await setValue('.dv-sheet textarea', 'Goals for Q4\n\n1. Ship DOCVIEWER 1.3.5\n2. Keep every file on device\n3. Make PDFs beautiful');
  await sleep(200);
  check('Create enabled after typing', !(await evaluate(`document.querySelector('.dv-sheet .dv-primary').disabled`)));
  await click('.dv-primary');
  const createdOk = await waitFor(`document.querySelector('.dv-viewer-title strong')?.textContent === 'Quarterly plan.pdf'`, 6000);
  check('Create PDF produces viewer for Quarterly plan.pdf', createdOk);
  const canvasOk1 = await waitFor(`(() => { const c = document.querySelector('.dv-pdf-page'); return c && c.width > 50 && c.height > 50; })()`, 6000);
  await sleep(600);
  check('PDF page canvas rendered after Create PDF', canvasOk1 && (await text('.dv-pdf-status')).includes('1 page'), await text('.dv-pdf-status'));
  await shot('full-05-created-pdf');
  await closeViewer();

  // Create text file
  await clickTool('Create text file');
  await sleep(300);
  check('Create text file sheet opens', (await sheetTitle()) === 'Create text file');
  await setValue('.dv-sheet input', 'Quick note');
  await setValue('.dv-sheet textarea', 'Hello from text creator');
  await sleep(150);
  await click('.dv-sheet .dv-primary');
  check('Create text file opens Quick note.txt', await waitFor(`document.querySelector('.dv-viewer-title strong')?.textContent === 'Quick note.txt'`, 5000));
  check('Text preview shows created content', await waitFor(`document.querySelector('.dv-text-preview')?.textContent.includes('Hello from text creator')`, 3000));
  await closeViewer();

  const runWorkbench = async (label, files, setup = async () => {}) => {
    await clickTool(label);
    await waitFor(`!!document.querySelector('.dv-workbench')`, 4000);
    if (files?.length) {
      await upload('.dv-workbench input[data-testid="tool-files"]', files);
      await sleep(300);
    }
    await setup();
    await waitFor(`(() => { const b = document.querySelector('.dv-workbench footer .dv-primary'); return b && !b.disabled; })()`, 6000);
    await click('.dv-workbench footer .dv-primary');
    const ok = await waitFor(`!!document.querySelector('.dv-work-results')`, 15000);
    const names = await evaluate(`[...document.querySelectorAll('.dv-work-results .dv-work-file strong')].map(s => s.textContent.trim())`);
    const err = await text('.dv-tool-error');
    const state = ok ? null : await evaluate(`(() => { const wb = document.querySelector('.dv-workbench'); if (!wb) return null; const btn = wb.querySelector('footer .dv-primary'); return { btn: btn ? btn.textContent.trim() : null, disabled: btn ? btn.disabled : null, text: wb.innerText.slice(0, 220) }; })()`);
    await click('.dv-workbench header button');
    await waitFor(`!document.querySelector('.dv-workbench')`, 3000);
    await sleep(200);
    return { ok, names, err, state };
  };

  // Image to PDF (single + multi)
  const img1 = await runWorkbench('Image to PDF', [`${SAMPLES}/photo-one.png`]);
  check('Image to PDF single names file photo-one.pdf', img1.ok && img1.names[0] === 'photo-one.pdf', img1);
  const img2 = await runWorkbench('Image to PDF', [`${SAMPLES}/photo-one.png`, `${SAMPLES}/photo-two.png`], async () => {
    await setValue('.dv-workbench input[maxlength="180"]', 'Scanned document');
  });
  check('Multi image PDF = Scanned document.pdf', img2.ok && img2.names[0] === 'Scanned document.pdf', img2);

  // Scan to PDF: dedicated scanner sheet (live capture â†’ review pages â†’ save PDF)
  await clickTool('Scan to PDF');
  await waitFor(`!!document.querySelector('.dv-scanner')`, 5000);
  check('Scan to PDF opens the dedicated scanner sheet', (await text('.dv-scanner-head h2')) === 'Scan to PDF' && await evaluate(`!document.querySelector('.dv-workbench')`));
  const scanLive = await waitFor(`document.querySelector('.dv-scanner-stage video')?.classList.contains('live')`, 9000);
  const scanVideo = await evaluate(`(() => { const v = document.querySelector('.dv-scanner-stage video'); return v ? { w: v.videoWidth, h: v.videoHeight } : null; })()`);
  check('Scanner shows the live camera preview', scanLive && scanVideo?.w > 0 && scanVideo?.h > 0, { scanLive, scanVideo });
  if (scanLive) {
    await shot('full-22a-scanner-live');
    await click('.dv-shutter');
    check('Scanner shutter captures a page thumbnail', await waitFor(`document.querySelectorAll('.dv-scan-thumb').length === 1`, 5000), await text('.dv-scan-issue'));
  }
  const scanCropBefore = await evaluate(`document.querySelector('.dv-scan-round')?.getAttribute('aria-pressed')`);
  await click('.dv-scan-round');
  await sleep(200);
  check('Scanner auto-crop toggle flips', (await evaluate(`document.querySelector('.dv-scan-round')?.getAttribute('aria-pressed')`)) !== scanCropBefore);
  check('Scanner provides camera-app fallback and gallery inputs', await evaluate(`!!document.querySelector('.dv-scanner input[type=file][accept="image/*"][capture]') && !!document.querySelector('.dv-scanner input[type=file][accept="image/*"]:not([capture])')`));
  const scanGallery = '.dv-scanner input[type=file][accept="image/*"]:not([capture])';
  await upload(scanGallery, [`${SAMPLES}/photo-one.png`, `${SAMPLES}/photo-two.png`]);
  const scanBeforeRemove = scanLive ? 3 : 2;
  check('Scanner gallery adds multi-page thumbnails', await waitFor(`document.querySelectorAll('.dv-scan-thumb').length === ${scanBeforeRemove}`, 6000), await evaluate(`document.querySelectorAll('.dv-scan-thumb').length`));
  await click('.dv-scan-thumb button');
  await sleep(350);
  const scanPages = scanBeforeRemove - 1;
  check('Scanner page can be removed before saving', (await evaluate(`document.querySelectorAll('.dv-scan-thumb').length`)) === scanPages);
  check('Scanner save button shows the page count', (await text('.dv-scanner-foot .dv-primary')).includes(`(${scanPages})`), await text('.dv-scanner-foot .dv-primary'));
  await shot('full-22b-scanner-pages');
  await click('.dv-scanner-foot .dv-primary');
  const scanSavedViewer = await waitFor(`!!document.querySelector('.dv-viewer') && !document.querySelector('.dv-scanner')`, 15000);
  const scanPdfName = await text('.dv-viewer-title strong');
  check('Scanner saves pages as Scan <date>.pdf', scanSavedViewer && /^Scan \d{2}-\d{2}-\d{4}\.pdf$/.test(scanPdfName), scanPdfName);
  const scanPdfCheck = await inspectPdf(scanPdfName);
  check('Scanned PDF contains every captured page with content', scanPdfCheck?.pages === scanPages && scanPdfCheck?.nonWhite > 100, scanPdfCheck);
  await sleep(500);
  await shot('full-22-scan-pdf');
  await closeViewer();

  // Camera unavailable â†’ scanner offers the phone camera / gallery fallback
  await evaluate(`(() => { window.__scanGum = navigator.mediaDevices.getUserMedia; navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Denied', 'NotAllowedError')); })()`);
  await clickTool('Scan to PDF');
  await waitFor(`!!document.querySelector('.dv-scanner')`, 5000);
  check('Scanner shows fallback actions when the camera is unavailable', await waitFor(`!!document.querySelector('.dv-scan-msg-actions')`, 6000) && (await evaluate(`document.querySelectorAll('.dv-scan-msg-actions button').length`)) === 2, await text('.dv-scan-msg h3'));
  await upload(scanGallery, [`${SAMPLES}/photo-one.png`]);
  check('Scanner fallback gallery photo becomes a page', await waitFor(`document.querySelectorAll('.dv-scan-thumb').length === 1`, 6000), await text('.dv-scan-issue'));
  await shot('full-22c-scanner-fallback');
  await click('.dv-scanner-head button');
  check('Closing the scanner with X discards unsaved pages', await waitFor(`!document.querySelector('.dv-scanner')`, 3000) && !(await evaluate(`!!document.querySelector('.dv-sheet')`)));
  await evaluate(`navigator.mediaDevices.getUserMedia = window.__scanGum`);

  // Word to PDF
  const wordRes = await runWorkbench('Word to PDF', [`${SAMPLES}/sample-word.docx`], async () => {
    check('Word to PDF does not show My files', await evaluate(`![...document.querySelectorAll('.dv-workbench button')].some(b => b.textContent.trim() === 'My files') && !document.querySelector('.dv-work-library')`));
  });
  check('Word to PDF produces sample-word.pdf', wordRes.ok && wordRes.names[0] === 'sample-word.pdf', wordRes);
  const wordPdfCheck = await inspectPdf('sample-word.pdf');
  check('Word to PDF output has rendered page content', wordPdfCheck?.pages > 0 && wordPdfCheck?.nonWhite > 100, wordPdfCheck);

  // Merge PDFs
  const mergeRes = await runWorkbench('Merge PDF', [`${SAMPLES}/first.pdf`, `${SAMPLES}/second.pdf`]);
  check('Merge PDF produces Merged document.pdf', mergeRes.ok && mergeRes.names[0] === 'Merged document.pdf', mergeRes);

  // PDF to Word
  const p2wRes = await runWorkbench('PDF to Word', [`${SAMPLES}/first.pdf`], async () => {
    check('PDF to Word defaults to image-based layout preservation', await evaluate(`document.querySelector('.dv-workbench select')?.value === 'image'`));
    check('PDF to Word does not show My files', await evaluate(`![...document.querySelectorAll('.dv-workbench button')].some(b => b.textContent.trim() === 'My files') && !document.querySelector('.dv-work-library')`));
  });
  check('PDF to Word produces first.docx', p2wRes.ok && p2wRes.names[0] === 'first.docx', p2wRes);
  const wordImageCheck = await inspectWordImages('first.docx');
  check('PDF to Word output embeds full-page image content', wordImageCheck?.media > 0 && wordImageCheck?.documentXml, wordImageCheck);

  // Split PDF (each page of a 2-page PDF)
  const splitRes = await runWorkbench('Split PDF', [], async () => {
    await clickWorkLibrary();
    await sleep(200);
    await evaluate(`[...document.querySelectorAll('.dv-work-library button')].find(b => b.textContent.trim() === 'Merged document.pdf')?.click()`);
    await waitFor(`!!document.querySelector('.dv-workbench select')`, 5000);
    await evaluate(`(() => { const s = document.querySelector('.dv-workbench select'); s.value = 'each'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  });
  check('Split PDF produces 2 PDFs', splitRes.ok && splitRes.names.length === 2, splitRes);

  // Protect PDF
  const protRes = await runWorkbench('Protect PDF', [`${SAMPLES}/first.pdf`], async () => {
    const inputs = await evaluate(`document.querySelectorAll('.dv-workbench input[type="password"]').length`);
    if (inputs >= 2) {
      await evaluate(`(() => {
        const els = document.querySelectorAll('.dv-workbench input[type="password"]');
        for (const el of els) {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'doc123');
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }
      })()`);
    }
  });
  check('Protect PDF produces first-protect.pdf', protRes.ok && protRes.names[0] === 'first-protect.pdf', protRes);

  // PPT to PDF (real multi-slide PPTX generated with pptxgenjs)
  const { default: PptxGenJS } = await import('pptxgenjs');
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_16x9';
  const s1 = pptx.addSlide();
  s1.background = { color: '1F2937' };
  s1.addText('Quarterly Report', { x: 0.8, y: 1.5, w: 8.4, h: 1, fontSize: 36, bold: true, color: 'FF8A3C' });
  s1.addText('Formatted subtitle text', { x: 0.8, y: 2.7, w: 8.4, h: 0.6, fontSize: 20, italic: true, color: 'FFFFFF' });
  s1.addImage({ path: `${SAMPLES}/photo-one.png`, x: 7.4, y: 4.1, w: 1.5, h: 1.5 });
  const s2 = pptx.addSlide();
  s2.addTable([
    [{ text: 'Item', options: { bold: true, fill: { color: 'FF8A3C' }, color: 'FFFFFF' } }, { text: 'Value', options: { bold: true, fill: { color: 'FF8A3C' }, color: 'FFFFFF' } }],
    ['Revenue', '$120k'],
  ], { x: 0.8, y: 1.0, w: 8.0, border: { pt: 1, color: 'CCCCCC' } });
  const buf = await pptx.write({ outputType: 'nodebuffer' });
  const { default: JSZip } = await import('jszip');
  const z = await JSZip.loadAsync(buf);
  const ct = (await z.file('[Content_Types].xml').async('string')).replace(/<Override[^>]*slideMaster2\.xml[^>]*\/>/g, '');
  z.file('[Content_Types].xml', ct);
  writeFileSync(`${OUT}/real-slides.pptx`, await z.generateAsync({ type: 'nodebuffer' }));
  const pptRes = await runWorkbench('PPT to PDF', [`${OUT}/real-slides.pptx`], async () => {
    check('PPT to PDF does not show My files', await evaluate(`![...document.querySelectorAll('.dv-workbench button')].some(b => b.textContent.trim() === 'My files') && !document.querySelector('.dv-work-library')`));
  });
  check('PPT to PDF produces real-slides.pdf', pptRes.ok && pptRes.names[0] === 'real-slides.pdf', pptRes);
  const pptPdfCheck = await inspectPdf('real-slides.pdf');
  check('PPT to PDF keeps all slides and renders visual content', pptPdfCheck?.pages === 2 && pptPdfCheck?.nonWhite > 100, pptPdfCheck);

  // Compress PDF (Recommended default reduces file size)
  const compRes = await runWorkbench('Compress PDF', [], async () => {
    await clickWorkLibrary();
    await sleep(200);
    await evaluate(`[...document.querySelectorAll('.dv-work-library button')].find(b => b.textContent.trim() === 'real-slides.pdf')?.click()`);
  });
  check('Compress PDF produces real-slides-compress.pdf', compRes.ok && compRes.names[0] === 'real-slides-compress.pdf', compRes);

  // Legacy Word (.doc) â†’ PDF using real piece-table text extraction
  const legacyWordRes = await runWorkbench('Word to PDF', [`${SAMPLES}/legacy-notes.doc`], async () => {
    check('Word to PDF explains legacy .doc text conversion', await waitFor(`document.querySelector('.dv-workbench')?.textContent.includes('Old .doc and .ppt files are converted from their extracted text')`, 4000));
  });
  check('Word to PDF converts legacy .doc to legacy-notes.pdf', legacyWordRes.ok && legacyWordRes.names[0] === 'legacy-notes.pdf', legacyWordRes);
  const legacyWordCheck = await inspectPdf('legacy-notes.pdf');
  check('Legacy .doc PDF renders converted content', legacyWordCheck?.pages >= 1 && legacyWordCheck?.nonWhite > 100, legacyWordCheck);
  const legacyWordText = await pdfText('legacy-notes.pdf');
  check('Legacy .doc text preserved in converted PDF', /Legacy DOC report/i.test(legacyWordText || '') && /Second line/i.test(legacyWordText || ''), legacyWordText);

  // Legacy PowerPoint (.ppt) â†’ PDF using real slide text atoms
  const legacyPptRes = await runWorkbench('PPT to PDF', [`${SAMPLES}/legacy-deck.ppt`], async () => {
    check('PPT to PDF explains legacy .ppt text conversion', await waitFor(`document.querySelector('.dv-workbench')?.textContent.includes('Old .doc and .ppt files are converted from their extracted text')`, 4000));
  });
  check('PPT to PDF converts legacy .ppt to legacy-deck.pdf', legacyPptRes.ok && legacyPptRes.names[0] === 'legacy-deck.pdf', legacyPptRes);
  const legacyPptCheck = await inspectPdfPages('legacy-deck.pdf', [1, 2]);
  check('Legacy .ppt PDF keeps both slides with content', legacyPptCheck?.pages === 2 && legacyPptCheck?.nonWhite?.[1] > 100 && legacyPptCheck?.nonWhite?.[2] > 100, legacyPptCheck);
  const legacyPptText = await pdfText('legacy-deck.pdf');
  check('Legacy .ppt text preserved in converted PDF', /Quarterly review/i.test(legacyPptText || '') && /Second legacy slide/i.test(legacyPptText || ''), legacyPptText);

  // Broken legacy file fails with a friendly message instead of crashing
  await clickTool('Word to PDF');
  await waitFor(`!!document.querySelector('.dv-workbench')`, 4000);
  await upload('.dv-workbench input[data-testid="tool-files"]', [`${SAMPLES}/broken-legacy.doc`]);
  await sleep(300);
  await waitFor(`(() => { const b = document.querySelector('.dv-workbench footer .dv-primary'); return b && !b.disabled; })()`, 4000);
  await click('.dv-workbench footer .dv-primary');
  const brokenLegacyErr = (await waitFor(`!!document.querySelector('.dv-tool-error')`, 6000)) ? await text('.dv-tool-error') : '';
  check('Broken legacy .doc conversion reports a friendly error', /older Office file could not be read/i.test(brokenLegacyErr), brokenLegacyErr);
  await click('.dv-workbench header button');
  await waitFor(`!document.querySelector('.dv-workbench')`, 3000);
  await sleep(180);

  // Manage pages: insert blank + image pages, reorder, rotate and save
  await clickTool('Manage pages');
  await waitFor(`!!document.querySelector('.dv-workbench')`, 4000);
  await upload('.dv-workbench input[data-testid="tool-files"]', [`${SAMPLES}/first.pdf`]);
  const manageReady = await waitFor(`document.querySelectorAll('.dv-page-list .dv-work-row').length === 1`, 6000);
  check('Manage pages lists the source PDF page', manageReady && (await text('.dv-page-list .dv-work-row')).includes('Page 1'), await text('.dv-page-list'));
  await evaluate(`(() => { const b = [...document.querySelectorAll('.dv-page-inserts button')].find(x => x.textContent.includes('Insert blank page')); if (b) b.click(); })()`);
  await sleep(300);
  check('Insert blank page adds a page row', await evaluate(`document.querySelectorAll('.dv-page-list .dv-work-row').length === 2 && [...document.querySelectorAll('.dv-page-list .dv-work-row')].some(r => r.textContent.includes('Blank page'))`));
  await upload('.dv-workbench input[data-testid="manage-page-image"]', [`${SAMPLES}/photo-one.png`]);
  const imageRowOk = await waitFor(`document.querySelectorAll('.dv-page-list .dv-work-row').length === 3 && [...document.querySelectorAll('.dv-page-list .dv-work-row')].some(r => r.textContent.includes('Image page') && r.textContent.includes('photo-one.png'))`, 5000);
  check('Insert image adds an image page row', imageRowOk, await text('.dv-page-list'));
  await evaluate(`(() => {
    const row = [...document.querySelectorAll('.dv-page-list .dv-work-row')].find(r => r.textContent.includes('Image page'));
    row?.querySelectorAll('button')[0]?.click();
    const src = [...document.querySelectorAll('.dv-page-list .dv-work-row')].find(r => r.textContent.includes('Page 1'));
    src?.querySelectorAll('button')[2]?.click();
  })()`);
  await sleep(350);
  const managedRows = await evaluate(`[...document.querySelectorAll('.dv-page-list .dv-work-row')].map(r => r.textContent.trim())`);
  check('Manage pages reorders image ahead of blank and rotates source', managedRows.length === 3 && /^Page 1\b/.test(managedRows[0]) && managedRows[0].includes('90') && managedRows[1].includes('Image page') && managedRows[2].includes('Blank page'), managedRows);
  await shot('full-22d-manage-pages');
  await click('.dv-workbench footer .dv-primary');
  const managedDone = await waitFor(`!!document.querySelector('.dv-work-results')`, 10000);
  const managedNames = await evaluate(`[...document.querySelectorAll('.dv-work-results .dv-work-file strong')].map(s => s.textContent.trim())`);
  check('Manage pages saves first-pages.pdf', managedDone && managedNames[0] === 'first-pages.pdf', { managedDone, managedNames, err: await text('.dv-tool-error') });
  await click('.dv-workbench header button');
  await waitFor(`!document.querySelector('.dv-workbench')`, 3000);
  await sleep(200);
  const managedCheck = await inspectPdfPages('first-pages.pdf', [1, 2, 3]);
  check('Managed PDF has 3 pages in the chosen order with rotated source first', managedCheck?.pages === 3 && managedCheck?.rotations?.[1] === 90, managedCheck);
  check('Managed PDF image page renders and blank page stays empty', managedCheck?.nonWhite?.[1] > 100 && managedCheck?.nonWhite?.[2] > 100 && managedCheck?.nonWhite?.[3] === 0, managedCheck?.nonWhite);

  // Remaining workbench tools open cleanly
  const otherTools = ['PDF to Image', 'Annotate', 'Fill & Sign', 'Manage pages', 'Unlock PDF'];
  let otherOk = 0;
  for (const label of otherTools) {
    await clickTool(label);
    await sleep(220);
    const open = await evaluate(`!!document.querySelector('.dv-workbench')`);
    if (open) otherOk += 1;
    if (label === 'Unlock PDF') {
      check('Unlock PDF does not show My files', await evaluate(`![...document.querySelectorAll('.dv-workbench button')].some(b => b.textContent.trim() === 'My files') && !document.querySelector('.dv-work-library')`));
    }
    await click('.dv-workbench header button');
    await sleep(160);
  }
  check(`All ${otherTools.length} remaining tools open workbench`, otherOk === otherTools.length, `${otherOk}/${otherTools.length}`);
  const overlaySource = await PDFDocument.create();
  const overlaySourcePage = overlaySource.addPage([612, 792]);
  const overlayFont = await overlaySource.embedFont(StandardFonts.Helvetica);
  overlaySourcePage.drawText('Selectable source text', { x: 40, y: 700, font: overlayFont, size: 18 });
  const overlayField = overlaySource.getForm().createTextField('overlayTest.field');
  overlayField.addToPage(overlaySourcePage, { x: 40, y: 650, width: 200, height: 28 });
  const overlayBytes = Buffer.from(await overlaySource.save()).toString('base64');
  const overlayPdf = await evaluate(`(async () => {
    const { editPdf, openPdf } = await import('/src/docviewer/pdfRender.js');
    const bytes = Uint8Array.from(atob(${JSON.stringify(overlayBytes)}), (value) => value.charCodeAt(0));
    const file = new File([bytes], 'overlay-preserve.pdf', { type: 'application/pdf' });
    const output = await editPdf(file, { 1: [
      { kind: 'highlight', x: 0.08, y: 0.08, w: 0.4, h: 0.05, color: '#ffdb5c', size: 14 },
      { kind: 'text', x: 0.1, y: 0.2, text: 'Added note', color: '#1f5fbf', size: 14 },
      { kind: 'replace', x: 0.05, y: 0.08, w: 0.45, h: 0.05, text: 'Covered', color: '#111111', size: 14 },
    ] });
    const reader = await openPdf(output);
    const resultPage = await reader.getPage(1);
    const text = (await resultPage.getTextContent()).items.map((item) => item.str).join(' ');
    const fieldNames = (await resultPage.getAnnotations()).map((item) => item.fieldName).filter(Boolean);
    await reader.destroy();
    return { text, fieldNames };
  })()`);
  check(
    'PDF edits preserve selectable source text and interactive form fields',
    overlayPdf.text.includes('Selectable source text') && overlayPdf.fieldNames.includes('overlayTest.field'),
    overlayPdf,
  );
  await evaluate(`window.scrollTo(0, 760)`);
  await sleep(350);
  await shot('full-09-home-edit-tools');
  await evaluate(`window.scrollTo(0, 0)`);

  // ---------- D. Imports & previews ----------
  await upload('input[type=file][multiple]:not([accept="image/*"])', [
    `${SAMPLES}/budget.xlsx`,
    `${SAMPLES}/multi-sheet.xlsx`,
    `${SAMPLES}/notes.csv`,
    `${SAMPLES}/page.html`,
    `${SAMPLES}/readme.md`,
    `${SAMPLES}/slides.pptx`,
    `${OUT}/real-slides.pptx`,
    `${SAMPLES}/legacy-notes.doc`,
    `${SAMPLES}/legacy-deck.ppt`,
    `${SAMPLES}/photo-one.png`,
    `${SAMPLES}/sample-word.docx`,
    `${SAMPLES}/virus.exe`,
  ]);
  const xlsxOpen = await waitFor(`document.querySelector('.dv-viewer-title strong')?.textContent === 'budget.xlsx'`, 9000);
  check('Batch import opens first file (budget.xlsx)', xlsxOpen, await text('.dv-viewer-title strong'));
  const sheetOk = await waitFor(`document.querySelector('.dv-sheet-preview')?.textContent.includes('Notebook')`, 5000);
  check('XLSX preview renders table rows', sheetOk && (await text('.dv-sheet-preview')).includes('120'), await text('.dv-sheet-preview'));
  await shot('full-10-xlsx-preview');
  await closeViewer();

  // Recent tab lists the imported library; multi-sheet workbook tabs and long-sheet row limit
  await nav(1);
  await sleep(500);
  await openRecentFile('multi-sheet.xlsx');
  const tabsReady = await waitFor(`document.querySelectorAll('.dv-sheet-tabs button').length === 4`, 6000);
  const tabNames = await evaluate(`[...document.querySelectorAll('.dv-sheet-tabs button')].map(b => b.textContent.trim())`);
  check('XLSX viewer shows worksheet tabs', tabsReady && tabNames.join('|') === 'Summary|Costs|Notes|Long', tabNames);
  check('First worksheet is active by default', await evaluate(`document.querySelector('.dv-sheet-tabs button[aria-selected="true"]')?.textContent.trim() === 'Summary' && document.querySelector('.dv-sheet-name')?.textContent === 'Summary'`));
  await evaluate(`[...document.querySelectorAll('.dv-sheet-tabs button')].find(b => b.textContent.trim() === 'Costs')?.click()`);
  await sleep(300);
  check('Clicking a tab switches worksheet data', (await text('.dv-sheet-name')) === 'Costs' && await evaluate(`document.querySelector('.dv-sheet-preview table')?.textContent.includes('Jan') && document.querySelector('.dv-sheet-preview table')?.textContent.includes('40') && !document.querySelector('.dv-sheet-preview table')?.textContent.includes('Sales')`), await text('.dv-sheet-name'));
  await evaluate(`[...document.querySelectorAll('.dv-sheet-tabs button')].find(b => b.textContent.trim() === 'Long')?.click()`);
  await sleep(400);
  const longInfo = await evaluate(`({ rows: document.querySelectorAll('.dv-sheet-preview tbody tr').length, limit: document.querySelector('.dv-sheet-limit')?.textContent || '' })`);
  check('Long worksheet caps at 300 rows and explains the limit', longInfo.rows === 300 && longInfo.limit === 'Showing the first 300 of 302 rows.', longInfo);
  await shot('full-10b-xlsx-tabs');
  await closeViewer();

  await nav(1);
  await sleep(500);
  check('Unsupported .exe was rejected from library', !(await evaluate(`[...document.querySelectorAll('.dv-file-row strong')].some(s => s.textContent === 'virus.exe')`)));
  const allNames = await evaluate(`[...document.querySelectorAll('.dv-file-row strong')].map(s => s.textContent)`);
  logs.push({ library: allNames });

  // HTML preview + sanitization
  await openRecentFile('page.html');
  await waitFor(`document.querySelector('.dv-doc-preview h1')?.textContent === 'HTML preview'`, 4000);
  check('HTML preview rendered', (await text('.dv-doc-preview h1')) === 'HTML preview');
  await sleep(300);
  check('HTML preview is sanitized (scripts/onerror stripped)', await evaluate(`!document.querySelector('.dv-doc-preview script') && !document.querySelector('.dv-doc-preview [onerror]') && window.__xss === undefined`));
  await shot('full-11-html-preview');
  await closeViewer();

  // Image preview
  await openRecentFile('photo-one.png');
  const imgOk = await waitFor(`(() => { const i = document.querySelector('.dv-image-stage img'); return i && i.complete && i.naturalWidth > 100; })()`, 4000);
  check('Image preview loads', imgOk);
  await closeViewer();

  // DOCX direct preview (styled document renderer with text fallback)
  await openRecentFile('sample-word.docx');
  const docxFrameOk = await waitFor(`(() => { const f = document.querySelector('.dv-office-frame'); return !!(f && f.contentDocument && /Hello from Word/.test(f.contentDocument.body?.textContent || '')); })()`, 5000);
  const docxStyled = docxFrameOk && await evaluate(`(() => { const d = document.querySelector('.dv-office-frame').contentDocument; return !!d.querySelector('section.docx, .docx') && /Second paragraph & more/.test(d.body.textContent); })()`);
  check('DOCX preview renders styled document with paragraphs', docxStyled, await text('.dv-viewer-title strong'));
  check('DOCX preview frame fits the viewer width', await evaluate(`(() => { const f = document.querySelector('.dv-office-frame'); const r = f.getBoundingClientRect(); return r.width > 200 && r.right <= window.innerWidth + 1; })()`));
  await shot('full-11b-docx-preview');
  await closeViewer();

  // Converted PDF -> Word opens; page artwork is embedded as images by default.
  await openRecentFile('first.docx');
  await waitFor(`document.querySelector('.dv-viewer-title strong')?.textContent === 'first.docx' && !document.querySelector('.dv-viewer-message')`, 4000);
  check('PDF to Word image-mode output opens without preview errors', await evaluate(`document.querySelector('.dv-viewer-title strong')?.textContent === 'first.docx' && !document.querySelector('.dv-viewer-message')`));
  await closeViewer();

  // Converted PPT -> PDF renders landscape slides cleanly; reader toolbar: zoom, pager, share
  await openRecentFile('real-slides.pdf');
  await waitFor(`document.querySelector('.dv-pdf-page')?.width > 100`, 5000);
  await sleep(300);
  const toolbarInfo = await evaluate(`({ toolbar: !!document.querySelector('.dv-pdf-toolbar'), buttons: [...document.querySelectorAll('.dv-pdf-toolbar button')].map(b => b.getAttribute('aria-label')), zoom: document.querySelector('.dv-pdf-zoom')?.textContent.trim(), total: document.querySelector('.dv-pdf-total')?.textContent.trim(), input: document.querySelector('.dv-pdf-page-input')?.value })`);
  check('PDF reader shows zoom, page jump and share controls', toolbarInfo.toolbar && toolbarInfo.zoom === '100%' && toolbarInfo.total === '/ 2' && toolbarInfo.input === '1' && toolbarInfo.buttons.includes('Zoom in') && toolbarInfo.buttons.includes('Zoom out') && toolbarInfo.buttons.includes('Go to page') && toolbarInfo.buttons.includes('Share PDF'), toolbarInfo);
  const pdfWidth0 = await evaluate(`document.querySelector('.dv-pdf-page').style.width`);
  await click('button[aria-label="Zoom in"]');
  await sleep(350);
  const zoomIn = await evaluate(`({ zoom: document.querySelector('.dv-pdf-zoom')?.textContent.trim(), width: document.querySelector('.dv-pdf-page')?.style.width })`);
  check('PDF zoom in steps to 125% and widens the page', zoomIn.zoom === '125%' && parseFloat(zoomIn.width) > parseFloat(pdfWidth0), zoomIn);
  await shot('full-22f-pdf-zoom');
  await click('button[aria-label="Zoom out"]');
  await click('button[aria-label="Zoom out"]');
  await sleep(400);
  check('PDF zoom out steps down to 75%', (await text('.dv-pdf-zoom')) === '75%', await text('.dv-pdf-zoom'));
  await click('button[aria-label="Reset zoom"]');
  await sleep(400);
  const zoomReset = await evaluate(`({ zoom: document.querySelector('.dv-pdf-zoom')?.textContent.trim(), width: document.querySelector('.dv-pdf-page')?.style.width })`);
  check('Tapping the zoom percentage resets to 100%', zoomReset.zoom === '100%' && parseFloat(zoomReset.width) === parseFloat(pdfWidth0), zoomReset);
  // Zoom in to 200% so the two landscape slides overflow the stage and page jump scrolls
  for (let i = 0; i < 4; i += 1) { await click('button[aria-label="Zoom in"]'); await sleep(160); }
  await sleep(350);
  check('PDF zoom in four steps reaches 200%', (await text('.dv-pdf-zoom')) === '200%', await text('.dv-pdf-zoom'));
  const beforeJump = await evaluate(`({ top: (() => { const stage = document.querySelector('.dv-pdf-stage'); const c = stage.querySelector('canvas[data-page="2"]'); return c.getBoundingClientRect().top - stage.getBoundingClientRect().top; })(), scrollTop: document.querySelector('.dv-pdf-stage').scrollTop })`);
  // Page jump: type 2, go; must activate next-page and scroll page 2 into view
  await evaluate(`document.querySelector('.dv-pdf-page-input').focus()`);
  await setValue('.dv-pdf-page-input', '2');
  await click('.dv-pdf-go');
  await sleep(700);
  const jump2 = await evaluate(`(() => { const stage = document.querySelector('.dv-pdf-stage'); const c = stage.querySelector('canvas[data-page="2"]'); const top = c.getBoundingClientRect().top - stage.getBoundingClientRect().top; const height = c.getBoundingClientRect().height; const prev = document.querySelector('.dv-pdf-toolbar button[aria-label="Previous page"]'); const next = document.querySelector('.dv-pdf-toolbar button[aria-label="Next page"]'); return { input: document.querySelector('.dv-pdf-page-input').value, top, height, stageH: stage.clientHeight, scrollTop: stage.scrollTop, prevDisabled: prev.disabled, nextDisabled: next.disabled }; })()`);
  check('Go to page jumps to page 2 and updates pager bounds', beforeJump.top > 100 && jump2.scrollTop > 40 && jump2.top < beforeJump.top - 40 && jump2.top >= -12 && jump2.top + jump2.height <= jump2.stageH + 12 && jump2.input === '2' && !jump2.prevDisabled && jump2.nextDisabled, { beforeJump, jump2 });
  await shot('full-22g-pdf-page2');
  // Prev button returns to page 1
  await click('.dv-pdf-toolbar button[aria-label="Previous page"]');
  await sleep(700);
  const back1 = await evaluate(`(() => { const stage = document.querySelector('.dv-pdf-stage'); const c = stage.querySelector('canvas[data-page="1"]'); const top = c.getBoundingClientRect().top - stage.getBoundingClientRect().top; const prev = document.querySelector('.dv-pdf-toolbar button[aria-label="Previous page"]'); const next = document.querySelector('.dv-pdf-toolbar button[aria-label="Next page"]'); return { input: document.querySelector('.dv-pdf-page-input').value, top, scrollTop: stage.scrollTop, prevDisabled: prev.disabled, nextDisabled: next.disabled }; })()`);
  check('Previous page returns to page 1', back1.input === '1' && back1.top >= -12 && back1.top <= 90 && back1.scrollTop < 40 && back1.prevDisabled && !back1.nextDisabled, back1);
  // Share action uses Web Share when available
  await evaluate(`(() => { window.__sharedFiles = []; try { Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true }); } catch {} try { Object.defineProperty(navigator, 'share', { configurable: true, value: async (data) => { window.__sharedFiles.push(...(data.files || []).map((f) => f.name)); } }); } catch {} })()`);
  await click('.dv-pdf-share');
  await sleep(400);
  check('PDF Share sends the file to the share sheet', await evaluate(`(window.__sharedFiles || []).includes('real-slides.pdf')`), await evaluate(`window.__sharedFiles || []`));
  await sleep(500);
  await shot('full-22-ppt-pdf');
  await closeViewer();

  // CSV + MD
  await openRecentFile('notes.csv');
  await waitFor(`document.querySelector('.dv-sheet-preview')?.textContent.includes('Asha')`, 4000);
  check('CSV preview renders table', (await text('.dv-sheet-preview')).includes('91'));
  await closeViewer();
  await openRecentFile('readme.md');
  await waitFor(`document.querySelector('.dv-text-preview')?.textContent.includes('Markdown file')`, 3000);
  check('Markdown preview renders text', (await text('.dv-text-preview')).includes('Plain text preview works.'));
  await closeViewer();

  // Rename file from Recent
  await evaluate(`(() => { const row = [...document.querySelectorAll('.dv-file-row')].find(r => r.querySelector('strong')?.textContent === 'readme.md'); row?.querySelector('button[aria-label^="Rename"]')?.click(); })()`);
  await sleep(250);
  check('Rename sheet opens', (await sheetTitle()) === 'Rename');
  await setValue('.dv-sheet input', 'readme-renamed');
  await sleep(150);
  await click('.dv-sheet .dv-primary');
  await sleep(350);
  check('File renamed to readme-renamed.md', await evaluate(`[...document.querySelectorAll('.dv-file-row strong')].some(s => s.textContent === 'readme-renamed.md')`));
  await evaluate(`(() => { const row = [...document.querySelectorAll('.dv-file-row')].find(r => r.querySelector('strong')?.textContent === 'readme-renamed.md'); row?.querySelector('button[aria-label^="Rename"]')?.click(); })()`);
  await sleep(200);
  await setValue('.dv-sheet input', 'readme');
  await sleep(150);
  await click('.dv-sheet .dv-primary');
  await sleep(300);

  // Real multi-slide PPTX preview renders slides instead of the fallback
  await openRecentFile('real-slides.pptx');
  const deckOk = await waitFor(`document.querySelectorAll('.dv-pptx-preview .pptx-preview-slide-wrapper').length === 2`, 9000);
  const deckInfo = await evaluate(`(() => { const host = document.querySelector('.dv-pptx-preview'); const slide = host?.querySelector('.pptx-preview-slide-wrapper'); const r = slide?.getBoundingClientRect(); return { wrappers: host?.querySelectorAll('.pptx-preview-slide-wrapper').length || 0, count: document.querySelector('.dv-slide-count')?.textContent.trim() || '', hasFallback: !!document.querySelector('.dv-viewer-message'), width: r?.width || 0, right: r?.right || 0 }; })()`);
  check('PPTX preview renders both slides with a slide count', deckOk && deckInfo.wrappers === 2 && deckInfo.count === '2 slides' && !deckInfo.hasFallback, deckInfo);
  check('PPTX slide preview fits the mobile viewport', deckInfo.width > 200 && deckInfo.width <= 390 && deckInfo.right <= 391, deckInfo);
  await shot('full-11c-pptx-preview');
  await closeViewer();

  // Legacy .doc preview shows extracted text with a legacy note
  await openRecentFile('legacy-notes.doc');
  const legacyDocView = await waitFor(`document.querySelector('.dv-text-preview')?.textContent.includes('Legacy DOC report')`, 6000);
  const legacyDocText = await text('.dv-text-preview');
  const legacyDocNote = await text('.dv-legacy-note');
  check('Legacy .doc opens with extracted text and a note', legacyDocView && legacyDocText.includes('Second line') && /Unicode caf.{1,3}/.test(legacyDocText) && legacyDocNote.includes('older .doc'), { legacyDocText, legacyDocNote });
  await shot('full-11d-legacy-doc');
  await closeViewer();

  // Legacy .ppt preview shows extracted slides with a legacy note and slide count
  await openRecentFile('legacy-deck.ppt');
  const legacyPptView = await waitFor(`document.querySelector('.dv-text-preview')?.textContent.includes('Quarterly review')`, 6000);
  const legacyPptViewInfo = { text: await text('.dv-text-preview'), note: await text('.dv-legacy-note'), count: await text('.dv-slide-count') };
  check('Legacy .ppt opens with extracted slides, count and note', legacyPptView && legacyPptViewInfo.text.includes('Second legacy slide') && legacyPptViewInfo.count === '2 slides' && legacyPptViewInfo.note.includes('older .ppt'), legacyPptViewInfo);
  await shot('full-11e-legacy-ppt');
  await closeViewer();

  // PPT message
  await openRecentFile('slides.pptx');
  check('PPT preview shows friendly message', (await text('.dv-viewer-message h3')) === 'PowerPoint preview' && (await evaluate(`!!document.querySelector('.dv-viewer-message button')`)));
  await closeViewer();

  // PDF reopen and scroll lazy load check (multi page?)
  await nav(0);
  await sleep(400);
  const homeCount = async () => evaluate(`[...document.querySelectorAll('.dv-category')].find(c => c.querySelector('strong')?.textContent === 'All')?.querySelector('small')?.textContent`);
  check('Library count after 16 created + 11 imported + 2 seeded = 29', (await homeCount()) === '29', await homeCount());
  const counts = await evaluate(`Object.fromEntries([...document.querySelectorAll('.dv-category')].map(c => [c.querySelector('strong').textContent, c.querySelector('small').textContent]))`);
  logs.push({ counts });
  check('Category counts correct', counts.PDF === '15' && counts.Word === '3' && counts.Excel === '3' && counts.PPT === '3' && counts.TXT === '4', counts);

  // ---------- D2. Folders (Directories) & sorting ----------
  await clickCategory('Directories');
  await sleep(500);
  check('Directories card opens the folder browser', (await text('.dv-list-title h1')) === 'Directories' && await evaluate(`!!document.querySelector('.dv-dir-root') && !!document.querySelector('.dv-folder-new') && !document.querySelector('.dv-folder-row')`), await text('.dv-list-title'));
  check('Folder browser header counts folders and loose files', (await text('.dv-list-title span')).includes('0 folders') && (await text('.dv-list-title span')).includes('29 files') && (await evaluate(`document.querySelectorAll('.dv-file-list .dv-file-row').length`)) === 29, await text('.dv-list-title span'));

  const submitFolder = async (name) => {
    await setValue('.dv-sheet input', name);
    await sleep(180);
    await click('.dv-sheet-footer .dv-primary');
    await sleep(500);
  };
  await click('.dv-folder-new');
  await sleep(300);
  check('New folder sheet opens with Create disabled while empty', (await sheetTitle()) === 'New folder' && await evaluate(`document.querySelector('.dv-sheet-footer .dv-primary')?.disabled`));
  await submitFolder('Work');
  check('Creating Work opens the new empty folder', (await text('.dv-dir-current')) === 'Work' && (await text('.dv-list-title h1')) === 'Work' && (await text('.dv-empty h3')) === 'This folder is empty' && (await text('.dv-list-title span')) === '0 files', { title: await text('.dv-list-title h1'), empty: await text('.dv-empty h3') });
  await click('.dv-dir-back');
  await sleep(350);
  check('Folder back button returns to root with Work listed', (await text('.dv-list-title h1')) === 'Directories' && await evaluate(`[...document.querySelectorAll('.dv-folder-row')].some(r => r.querySelector('strong')?.textContent === 'Work' && r.querySelector('small')?.textContent === '0 files')`), await evaluate(`[...document.querySelectorAll('.dv-folder-row')].map(r => r.textContent.trim())`));

  await click('.dv-folder-new'); await sleep(300);
  await submitFolder('Bills');
  check('Second folder Bills opens', (await text('.dv-dir-current')) === 'Bills' && (await text('.dv-empty h3')) === 'This folder is empty');
  await click('.dv-dir-back'); await sleep(350);
  await click('.dv-folder-new'); await sleep(300);
  await submitFolder('bills');
  const dupErr = await text('.dv-sheet [role="alert"]');
  check('Duplicate folder name is rejected with an error', dupErr === 'A folder with this name already exists.' && await evaluate(`!!document.querySelector('.dv-sheet')`), dupErr);
  await closeSheet(); await sleep(250);
  check('Duplicate sheet closes without creating a folder', (await evaluate(`document.querySelectorAll('.dv-folder-row').length`)) === 2 && await evaluate(`!!document.querySelector('.dv-dir-root')`));

  // Move Getting started.txt into Work
  await evaluate(`(() => { const row = [...document.querySelectorAll('.dv-file-row')].find(r => r.querySelector('strong')?.textContent === 'Getting started.txt'); row?.querySelector('button[aria-label^="Change folder for"]')?.click(); })()`);
  await sleep(350);
  check('Move sheet lists folders plus root', (await sheetTitle()) === 'Move to folder' && (await evaluate(`document.querySelectorAll('.dv-move-list .dv-choice').length`)) === 3 && (await text('.dv-sheet-head p')) === 'Getting started.txt', await evaluate(`[...document.querySelectorAll('.dv-move-list .dv-choice strong')].map(s => s.textContent)`));
  await clickByText('.dv-move-list .dv-choice', 'strong', 'Work');
  await sleep(500);
  const movedToast = await text('.dv-toast span');
  check('File moves into Work with confirmation', movedToast.includes('Moved to') && movedToast.includes('Work') && !(await evaluate(`[...document.querySelectorAll('.dv-file-row strong')].some(s => s.textContent === 'Getting started.txt')`)), movedToast);
  check('Folder row shows its new file count', await evaluate(`[...document.querySelectorAll('.dv-folder-row')].some(r => r.querySelector('strong')?.textContent === 'Work' && r.querySelector('small')?.textContent === '1 file')`), await evaluate(`[...document.querySelectorAll('.dv-folder-row')].map(r => r.textContent.trim())`));

  await evaluate(`(() => { const row = [...document.querySelectorAll('.dv-folder-row')].find(r => r.querySelector('strong')?.textContent === 'Work'); row?.querySelector('.dv-folder-open')?.click(); })()`);
  await sleep(400);
  check('Opening Work lists its moved file', (await text('.dv-list-title h1')) === 'Work' && (await text('.dv-file-row strong')) === 'Getting started.txt' && (await text('.dv-list-title span')) === '1 file');
  await shot('full-20b-folder-files');
  await click('.dv-dir-action[aria-label^="Rename folder"]');
  await sleep(300);
  check('Rename folder sheet prefills current name', (await sheetTitle()) === 'Rename folder' && (await evaluate(`document.querySelector('.dv-sheet input')?.value`)) === 'Work');
  await submitFolder('Projects');
  check('Folder renames to Projects in the browser', (await text('.dv-dir-current')) === 'Projects' && (await text('.dv-list-title h1')) === 'Projects' && !(await evaluate(`!!document.querySelector('.dv-sheet')`)));
  await click('.dv-dir-action[aria-label^="Delete folder"]');
  await sleep(300);
  check('Delete folder sheet explains files are moved, not deleted', (await sheetTitle()) === 'Delete folder' && (await text('.dv-sheet-text')).includes('moved back to Directories and are not deleted'), await text('.dv-sheet-text'));
  await click('.dv-sheet-footer .dv-primary');
  await sleep(550);
  const delToast = await text('.dv-toast span');
  check('Deleting Projects moves its file back to root', await evaluate(`!!document.querySelector('.dv-dir-root') && ![...document.querySelectorAll('.dv-folder-row strong')].some(s => s.textContent === 'Projects') && [...document.querySelectorAll('.dv-file-row strong')].some(s => s.textContent === 'Getting started.txt')`), delToast);
  check('Folder delete toast reports the moved file', delToast.includes('Deleted folder') && delToast.includes('Projects') && delToast.includes('1 files moved'), delToast);

  // Move photo-one.png into Bills, then create-and-move notes.csv into a new Receipts folder
  await evaluate(`(() => { const row = [...document.querySelectorAll('.dv-file-row')].find(r => r.querySelector('strong')?.textContent === 'photo-one.png'); row?.querySelector('button[aria-label^="Change folder for"]')?.click(); })()`);
  await sleep(350);
  check('Move sheet now offers only Bills and root', (await evaluate(`[...document.querySelectorAll('.dv-move-list .dv-choice strong')].map(s => s.textContent).join('|')`)) === 'Bills|No folder (root)');
  await clickByText('.dv-move-list .dv-choice', 'strong', 'Bills');
  await sleep(500);
  check('photo-one.png moved into Bills', await evaluate(`[...document.querySelectorAll('.dv-folder-row')].some(r => r.querySelector('strong')?.textContent === 'Bills' && r.querySelector('small')?.textContent === '1 file') && [...document.querySelectorAll('.dv-file-row strong')].every(s => s.textContent !== 'photo-one.png')`));

  await evaluate(`(() => { const row = [...document.querySelectorAll('.dv-file-row')].find(r => r.querySelector('strong')?.textContent === 'notes.csv'); row?.querySelector('button[aria-label^="Change folder for"]')?.click(); })()`);
  await sleep(350);
  await setValue('.dv-sheet .dv-field input', 'Receipts');
  await sleep(200);
  await click('.dv-sheet .dv-primary');
  await sleep(650);
  check('Create folder and move adds notes.csv to new Receipts folder', !(await evaluate(`!!document.querySelector('.dv-sheet')`)) && await evaluate(`[...document.querySelectorAll('.dv-folder-row')].some(r => r.querySelector('strong')?.textContent === 'Receipts' && r.querySelector('small')?.textContent === '1 file') && [...document.querySelectorAll('.dv-file-row strong')].every(s => !['notes.csv', 'photo-one.png'].includes(s.textContent))`), await evaluate(`[...document.querySelectorAll('.dv-folder-row')].map(r => r.textContent.trim())`));
  await evaluate(`(() => { const row = [...document.querySelectorAll('.dv-folder-row')].find(r => r.querySelector('strong')?.textContent === 'Receipts'); row?.querySelector('button[aria-label^="Delete folder"]')?.click(); })()`);
  await sleep(350);
  await click('.dv-sheet-footer .dv-primary');
  await sleep(550);
  check('Deleting Receipts returns notes.csv to root', await evaluate(`![...document.querySelectorAll('.dv-folder-row strong')].some(s => s.textContent === 'Receipts') && [...document.querySelectorAll('.dv-file-row strong')].some(s => s.textContent === 'notes.csv')`));

  // Folders and assignments persist across reload
  await send('Page.reload');
  await waitFor(`!document.querySelector('.dv-splash') && !!document.querySelector('.dv-category')`, 9000);
  const persistedAll = await waitFor(`[...document.querySelectorAll('.dv-category')].find(c => c.querySelector('strong')?.textContent === 'All')?.querySelector('small')?.textContent === '29'`, 6000);
  check('Folders and files persist after reload (All=29)', persistedAll, await homeCount());
  await clickCategory('Directories');
  await sleep(500);
  check('Bills folder persists at root after reload', await evaluate(`[...document.querySelectorAll('.dv-folder-row')].some(r => r.querySelector('strong')?.textContent === 'Bills' && r.querySelector('small')?.textContent === '1 file') && [...document.querySelectorAll('.dv-file-row strong')].every(s => s.textContent !== 'photo-one.png')`), await evaluate(`[...document.querySelectorAll('.dv-folder-row')].map(r => r.textContent.trim())`));
  await evaluate(`(() => { const row = [...document.querySelectorAll('.dv-folder-row')].find(r => r.querySelector('strong')?.textContent === 'Bills'); row?.querySelector('.dv-folder-open')?.click(); })()`);
  await sleep(400);
  check('Opening persisted Bills lists photo-one.png', (await text('.dv-list-title h1')) === 'Bills' && (await text('.dv-file-row strong')) === 'photo-one.png');
  await click('.dv-file-row button[aria-label^="Change folder for"]');
  await sleep(350);
  await clickByText('.dv-move-list .dv-choice', 'strong', 'No folder (root)');
  await sleep(500);
  const rootToast = await text('.dv-toast span');
  check('Moving to root empties Bills and restores the loose file', (await text('.dv-empty h3')) === 'This folder is empty' && (await evaluate(`![...document.querySelectorAll('.dv-file-row strong')].some(s => s.textContent === 'photo-one.png')`)) && rootToast === 'Moved out of folders.', rootToast);
  await click('.dv-dir-back');
  await sleep(350);
  check('photo-one.png appears in loose files again', await evaluate(`[...document.querySelectorAll('.dv-file-row strong')].some(s => s.textContent === 'photo-one.png')`));
  await evaluate(`(() => { const row = [...document.querySelectorAll('.dv-folder-row')].find(r => r.querySelector('strong')?.textContent === 'Bills'); row?.querySelector('button[aria-label^="Delete folder"]')?.click(); })()`);
  await sleep(350);
  await click('.dv-sheet-footer .dv-primary');
  await sleep(550);
  const lastFolderToast = await text('.dv-toast span');
  check('Deleting the empty Bills folder leaves zero folders', (await evaluate(`document.querySelectorAll('.dv-folder-row').length`)) === 0 && lastFolderToast.includes('Deleted folder') && lastFolderToast.includes('Bills'), lastFolderToast);

  // Sorting: all five options reorder the list and persist
  await nav(0);
  await sleep(300);
  await clickCategory('All');
  await sleep(500);
  check('All category returns to a flat file list', (await text('.dv-list-title h1')) === 'All' && (await evaluate(`document.querySelectorAll('.dv-file-row').length`)) === 29 && !(await evaluate(`!!document.querySelector('.dv-dir-bar')`)));
  const sortOptions = await evaluate(`[...document.querySelectorAll('.dv-sort select option')].map(o => ({ value: o.value, label: o.textContent.trim() }))`);
  check('Sort selector offers five sort orders', sortOptions.map(o => o.value).join('|') === 'updated|name|size|added|opened' && sortOptions.map(o => o.label).every(label => label.length > 0), sortOptions);
  const orderMatches = (sort) => evaluate(`(async () => {
    const { loadFiles } = await import('/src/docviewer/store.js');
    const sort = ${JSON.stringify(sort)};
    const files = await loadFiles();
    const compare = (a, b) => {
      let r = 0;
      if (sort === 'name') r = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      else if (sort === 'size') r = (b.size || 0) - (a.size || 0);
      else if (sort === 'added') r = (b.addedAt || 0) - (a.addedAt || 0);
      else if (sort === 'opened') r = (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0);
      else r = (b.updatedAt || 0) - (a.updatedAt || 0);
      if (r !== 0) return r;
      if (sort === 'name') return (b.updatedAt || 0) - (a.updatedAt || 0);
      const byName = a.name.localeCompare(b.name);
      if (byName !== 0) return byName;
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    };
    files.sort(compare);
    const shown = [...document.querySelectorAll('.dv-file-row strong')].map(s => s.textContent);
    return { ok: JSON.stringify(files.map(f => f.name)) === JSON.stringify(shown), first: shown[0], stored: localStorage.getItem('docviewer-sort') };
  })()`);
  for (const value of ['updated', 'name', 'size', 'added', 'opened']) {
    await setSort(value);
    await sleep(350);
    const state = await orderMatches(value);
    check('Sort by ' + value + ' orders the full list', state.ok && state.stored === value, state);
  }
  await setSort('updated');
  await sleep(350);
  const beforeOpen = await evaluate(`(async () => { const { loadFiles } = await import('/src/docviewer/store.js'); const f = (await loadFiles()).find(x => x.name === 'photo-one.png'); return { updatedAt: f.updatedAt, lastOpenedAt: f.lastOpenedAt || 0, addedAt: f.addedAt }; })()`);
  await evaluate(`(() => { const row = [...document.querySelectorAll('.dv-file-row')].find(r => r.querySelector('strong')?.textContent === 'photo-one.png'); row?.querySelector('.dv-file-open')?.click(); })()`);
  await waitFor(`(() => { const i = document.querySelector('.dv-image-stage img'); return i && i.complete && i.naturalWidth > 100; })()`, 4000);
  await sleep(400);
  await closeViewer();
  const afterOpen = await evaluate(`(async () => { const { loadFiles } = await import('/src/docviewer/store.js'); const f = (await loadFiles()).find(x => x.name === 'photo-one.png'); return { updatedAt: f.updatedAt, lastOpenedAt: f.lastOpenedAt || 0, addedAt: f.addedAt }; })()`);
  check('Opening a file updates last opened but not last modified or added', afterOpen.lastOpenedAt > beforeOpen.lastOpenedAt && afterOpen.lastOpenedAt > Date.now() - 10000 && afterOpen.updatedAt === beforeOpen.updatedAt && afterOpen.addedAt === beforeOpen.addedAt, { beforeOpen, afterOpen });
  await setSort('opened');
  await sleep(400);
  const openedOrder = await orderMatches('opened');
  check('Last opened sort puts the most recently opened file first', openedOrder.ok && openedOrder.first === 'photo-one.png', openedOrder);
  await setSort('updated');
  await sleep(350);
  check('Sort order resets to Last modified for the remaining checks', (await evaluate(`document.querySelector('.dv-sort select')?.value`)) === 'updated' && (await evaluate(`localStorage.getItem('docviewer-sort')`)) === 'updated');

  // ---------- E. Trash / Recycle bin ----------
  await nav(1);
  await sleep(400);
  const trashByName = async (name) => evaluate(`(() => {
    const row = [...document.querySelectorAll('.dv-file-row')].find(r => r.querySelector('strong')?.textContent === ${JSON.stringify(name)});
    if (!row) return false;
    const btn = row.querySelector('button[aria-label^="Move "]');
    btn.click();
    return true;
  })()`);
  check('Trash slides.pptx from Recent', await trashByName('slides.pptx'));
  await sleep(500);
  check('File removed from Recent after trash', !(await evaluate(`[...document.querySelectorAll('.dv-file-row strong')].some(s => s.textContent === 'slides.pptx')`)));
  await nav(0);
  await sleep(350);
  await evaluate(`window.scrollTo(0, 900)`);
  await sleep(250);
  await clickTool('Recycle bin');
  await sleep(450);
  check('Recycle bin sheet lists 1 file', (await sheetTitle()) === 'Recycle bin' && (await evaluate(`document.querySelectorAll('.dv-trash-row').length`)) === 1 && (await text('.dv-trash-row strong')) === 'slides.pptx');
  await shot('full-12-recycle-bin');
  await click('.dv-trash-row button[aria-label^="Restore"]');
  await sleep(500);
  check('Restore empties bin view', (await evaluate(`document.querySelectorAll('.dv-trash-row').length`)) === 0 && (await text('.dv-empty.compact h3')) === 'The bin is empty');
  await closeSheet();
  await evaluate(`window.scrollTo(0, 0)`);
  await nav(1);
  await sleep(400);
  check('Restored file reappears in Recent', await evaluate(`[...document.querySelectorAll('.dv-file-row strong')].some(s => s.textContent === 'slides.pptx')`));
  await trashByName('slides.pptx');
  await sleep(350);
  await trashByName('readme.md');
  await sleep(350);
  await nav(0);
  await sleep(350);
  await evaluate(`window.scrollTo(0, 900)`);
  await sleep(250);
  await clickTool('Recycle bin');
  await sleep(400);
  check('Recycle bin lists 2 files', (await evaluate(`document.querySelectorAll('.dv-trash-row').length`)) === 2);
  await click('.dv-trash-row button[aria-label^="Delete"]');
  await sleep(400);
  check('Delete forever removes one item', (await evaluate(`document.querySelectorAll('.dv-trash-row').length`)) === 1);
  await evaluate(`window.confirm = () => true`);
  await click('.dv-sheet-footer .dv-danger');
  await sleep(500);
  check('Empty recycle bin clears everything and closes sheet', (await evaluate(`!document.querySelector('.dv-sheet')`)) && (await text('.dv-toast span')).includes('Recycle bin emptied.'), await text('.dv-toast span'));
  await sleep(250);
  await clickTool('Recycle bin');
  await sleep(450);
  check('Recycle bin is empty when reopened', (await evaluate(`document.querySelectorAll('.dv-trash-row').length`)) === 0 && (await text('.dv-empty.compact h3')) === 'The bin is empty');
  await closeSheet();
  await sleep(250);
  check('Home count 27 after trashing 2 files', (await homeCount()) === '27', await homeCount());
  await evaluate(`window.scrollTo(0, 0)`);

  // ---------- F. Settings ----------
  await nav(2);
  await sleep(500);
  check('Settings shows logo customization and developer credit', (await text('.dv-settings-title')) === 'Settings' && (await text('.dv-settings')).includes('Customize app logo') && (await text('.dv-settings')).includes('Developed by Harish') && !(await evaluate(`!!document.querySelector('.dv-free')`)));
  const settingsText = await text('.dv-settings');
  const rowNames = ['File Manager', 'Keep screen on', 'Scan crop settings', 'Default reader', 'Share App', 'Customize app logo', 'App theme', 'Language', 'FAQ', 'Feature notes', 'Feedback notes', 'Terms of use', 'Privacy Policy'];
  check('All 13 settings rows present', rowNames.every((n) => settingsText.includes(n)), rowNames.filter((n) => !settingsText.includes(n)));
  await clickSetting('Customize app logo');
  await sleep(350);
  const logoChoices = await evaluate(`[...document.querySelectorAll('.dv-logo-choice')].map((button) => ({
    label: button.querySelector('.dv-logo-choice-label strong')?.textContent,
    selected: button.getAttribute('aria-pressed') === 'true',
    isDefault: button.querySelector('.dv-logo-choice-label small')?.textContent === 'Default',
  }))`);
  check('Six supplied logos appear with DOCVIEWER classic as default', logoChoices.length === 6 && logoChoices[5].selected && logoChoices[5].isDefault && logoChoices[5].label === 'DOCVIEWER classic', logoChoices);
  await evaluate(`document.querySelectorAll('.dv-logo-choice')[0].click()`);
  await sleep(250);
  check('Choosing a logo saves it', (await evaluate(`localStorage.getItem('docviewer-logo')`)) === 'logo1' && (await text('.dv-settings')).includes('Smart document reader'));
  await clickSetting('Customize app logo');
  await sleep(250);
  await evaluate(`document.querySelectorAll('.dv-logo-choice')[5].click()`);
  await sleep(250);
  check('Sixth logo can be restored as the default choice', (await evaluate(`localStorage.getItem('docviewer-logo')`)) === 'logo6');
  check('Version label Version:1.3.5B', (await text('.dv-version')) === 'Version:1.3.5B');
  await shot('full-13-settings-top');

  await clickSetting('Keep screen on');
  await sleep(400);
  const awakeState = await evaluate(`({ on: !!document.querySelector('.dv-switch.on'), toast: document.querySelector('.dv-toast span')?.textContent || '' })`);
  logs.push({ keepScreenOn: awakeState });
  check('Keep screen on reacts without error', awakeState.on || awakeState.toast.length > 0, awakeState);
  if (awakeState.on) { await clickSetting('Keep screen on'); await sleep(250); }

  await clickSetting('Scan crop settings');
  await sleep(350);
  const scanOptions = await evaluate(`[...document.querySelectorAll('.dv-sheet .dv-choice')].map(b => b.textContent.trim())`);
  check('Scan crop settings sheet options', (await sheetTitle()) === 'Scan crop settings' && scanOptions.join('|') === 'Ask every time|Auto crop edges|Keep full page', scanOptions);
  await clickByText('.dv-sheet .dv-choice', 'span', 'Auto crop edges');
  await sleep(200);
  await click('.dv-sheet .dv-primary');
  await sleep(300);
  check('Scan crop selection saved to row subtitle', (await evaluate(`[...document.querySelectorAll('.dv-setting-row')].find(r => r.textContent.includes('Scan crop settings'))?.textContent.includes('Auto crop edges')`)));
  check('Scan crop saved to localStorage', (await evaluate(`localStorage.getItem('docviewer-scan-crop')`)) === 'auto');

  await clickSetting('Language');
  await sleep(350);
  check('Language sheet offers 23 languages', (await sheetTitle()) === 'Language' && await evaluate(`document.querySelectorAll('.dv-lang-choice').length === 23`));
  await closeSheet();
  await sleep(250);

  check('No premium promotion', await evaluate(`!document.querySelector('.dv-promo, .dv-crown, .dv-premium-art')`));

  check('No fake rating control', await evaluate(`!document.querySelector('button[aria-label="Rate DOCVIEWER"]')`));

  // FAQ
  await clickSetting('FAQ');
  await sleep(350);
  check('FAQ sheet has 5 questions', (await sheetTitle()) === 'FAQ' && (await evaluate(`document.querySelectorAll('.dv-faq details').length`)) === 5);
  await evaluate(`document.querySelector('.dv-faq details summary').click()`);
  await sleep(200);
  check('FAQ answer expands', await evaluate(`document.querySelector('.dv-faq details').open && document.querySelector('.dv-faq details p').textContent.includes('on this device')`));
  await shot('full-15-faq-open');
  await closeSheet();
  await sleep(250);

  for (const [row, title] of [['Terms of use', 'Terms of use'], ['Privacy Policy', 'Privacy Policy'], ['Default reader', 'Default reader']]) {
    await clickSetting(row);
    await sleep(320);
    check(`${row} sheet opens`, (await sheetTitle()) === title && (await evaluate(`document.querySelectorAll('.dv-sheet-text').length`)) >= 1, await sheetTitle());
    await closeSheet();
    await sleep(220);
  }

  // Feedback is sent to Supabase, never saved as a local text note.
  await clickSetting('Feedback');
  await sleep(350);
  check('Feedback sheet opens with disabled send', (await sheetTitle()) === 'Send feedback' && (await evaluate(`document.querySelector('.dv-sheet .dv-primary').disabled`)));
  check('Feedback explains offline/Supabase delivery', (await evaluate(`document.querySelector('.dv-sheet .dv-fineprint')?.textContent || ''`)).length > 20);
  await closeSheet();
  await sleep(220);

  // Theme: light
  await clickSetting('App theme');
  await sleep(350);
  const themeChoices = await evaluate(`[...document.querySelectorAll('.dv-sheet .dv-choice strong')].map(b => b.textContent)`);
  check('Theme sheet offers Dark / Light / System default', themeChoices.join('|') === 'Dark|Light|System default', themeChoices);
  await clickByText('.dv-sheet .dv-choice', 'strong', 'Light');
  await sleep(450);
  check('Light theme applies', (await evaluate(`document.documentElement.dataset.dvTheme`)) === 'light' && (await evaluate(`localStorage.getItem('docviewer-theme')`)) === 'light');
  await shot('full-16-settings-light');
  await nav(0);
  await sleep(450);
  await shot('full-17-home-light');
  await nav(2);
  await sleep(350);
  await clickSetting('App theme');
  await sleep(300);
  await clickByText('.dv-sheet .dv-choice', 'strong', 'System default');
  await sleep(400);
  const sysTheme = await evaluate(`document.documentElement.dataset.dvTheme`);
  check('System theme resolves to a concrete theme', sysTheme === 'light' || sysTheme === 'dark', sysTheme);
  await clickSetting('App theme');
  await sleep(300);
  await clickByText('.dv-sheet .dv-choice', 'strong', 'Dark');
  await sleep(400);
  check('Back to Dark theme', (await evaluate(`document.documentElement.dataset.dvTheme`)) === 'dark');
  await evaluate(`window.scrollTo(0, 700)`);
  await sleep(350);
  await shot('full-18-settings-scrolled');

  // File manager triggers hidden file input
  await evaluate(`window.scrollTo(0,0); window.__clicks = []; window.__origClick = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function () { if (this.type === 'file') { window.__clicks.push(this.accept || 'any'); return; } return window.__origClick.apply(this, arguments); }`);
  await clickSetting('File Manager');
  await sleep(250);
  const fmClicks = await evaluate(`window.__clicks.slice()`);
  check('File Manager opens file picker', fmClicks.length === 1 && fmClicks[0].includes('.pdf'), fmClicks);
  await clickSetting('Share App');
  await sleep(500);
  await evaluate(`HTMLInputElement.prototype.click = window.__origClick`);
  const shareToast = await text('.dv-toast span');
  logs.push({ shareToast });

  // Home header icons
  await nav(0);
  await sleep(350);
  check('Home has no crown', await evaluate(`!document.querySelector('[aria-label="Go premium"], .dv-crown')`));
  await click('.dv-feedback');
  await sleep(350);
  check('Home feedback link opens Feedback sheet', (await sheetTitle()) === 'Feedback notes');
  await closeSheet();
  await sleep(200);
  await click('button[aria-label="All files list"]');
  await sleep(300);
  check('Home list icon toggles list view', await evaluate(`!!document.querySelector('.dv-main.is-list') && document.querySelectorAll('.dv-row-chevron').length === 25`));
  await shot('full-21-home-list');
  await click('button[aria-label="All files list"]');
  await sleep(250);
  check('Home grid icon restores grid view', await evaluate(`!document.querySelector('.dv-main.is-list')`));

  // ---------- G. Layout checks across widths ----------
  const widths = [[360, 740], [390, 844], [430, 932], [1280, 900]];
  for (const [w, h] of widths) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600, screenWidth: w, screenHeight: h });
    await sleep(350);
    const overflow = await evaluate(`({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })`);
    check(`No horizontal overflow at ${w}px`, overflow.sw <= overflow.iw, overflow);
    if (w === 1280) await shot('full-19-desktop');
    if (w === 360) { await nav(2); await sleep(350); const o2 = await evaluate(`({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })`); check('No horizontal overflow at 360px settings', o2.sw <= o2.iw, o2); await nav(0); }
  }
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true, screenWidth: 390, screenHeight: 844 });
  await sleep(300);
  await nav(1);
  await sleep(400);
  await shot('full-20-recent-final');


  // Exercise every language through the real picker, then verify persistence.
  const localeRoot = 'C:/Users/HARISH S/OneDrive/Desktop/DOCOFFICE/src/docviewer/locales';
  await nav(2);
  let previous = JSON.parse(readFileSync(localeRoot + '/en.json', 'utf8'));
  for (const file of readdirSync(localeRoot).filter(f => f.endsWith('.json'))) {
    const code = file.slice(0, -5);
    const locale = JSON.parse(readFileSync(localeRoot + '/' + file, 'utf8'));
    await clickSetting(previous['settings.language']);
    await sleep(100);
    await click('.dv-lang-choice[lang="' + code + '"]');
    await sleep(120);
    check(code + ' picker applies language', (await text('.dv-settings-title')) === locale['settings.title']);
    await send('Page.reload');
    await waitFor('document.querySelectorAll(".dv-bottom button").length === 3 && !document.querySelector(".dv-splash")', 8000);
    await sleep(250);
    check(code + ' persists and sets direction', await evaluate('document.documentElement.lang === ' + JSON.stringify(code) + ' && document.documentElement.dir === ' + JSON.stringify(['ur','sd','ks'].includes(code)?'rtl':'ltr')));
    for (const index of [0, 1, 2]) {
      await nav(index); await sleep(100);
      check(code + ' layout screen ' + index, await evaluate('document.documentElement.scrollWidth <= innerWidth'));
    }
    check(code + ' localized settings after reload', (await text('.dv-settings-title')) === locale['settings.title']);
    if (['hi','ta','ur'].includes(code)) { await shot('locale-' + code + '-settings'); await nav(0); await sleep(100); await shot('locale-' + code + '-home'); await nav(2); }
    previous = locale;
  }

  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ passed: results.length - failed.length, total: results.length, failed, logs, errors }, null, 2));
  ws.close();
  }
} finally {
  chromeProcess.kill();
  await sleep(500);
  try { rmSync(PROFILE, { recursive: true, force: true }); } catch {}
}

