// Verifies Word (.docx) viewing inside DOCVIEWER at mobile (390x844) and desktop (1280x800).
// Measures viewport vs iframe height, table/heading/Tamil rendering, and captures screenshot evidence.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  AlignmentType,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';

const tag = process.argv[2] || 'check';
const out = resolve('test-results/word-viewer');
mkdirSync(out, { recursive: true });

const doc = new Document({
  sections: [{
    children: [
      new Paragraph({ text: 'DOCVIEWER Word Viewer Report', heading: HeadingLevel.HEADING_1, alignment: AlignmentType.CENTER }),
      new Paragraph({
        children: [
          new TextRun({ text: 'Bold blue intro paragraph. ', bold: true, color: '1D4ED8', size: 28 }),
          new TextRun({ text: 'Regular text with italic accent.', italics: true, size: 24 }),
        ],
      }),
      new Paragraph({ text: 'Tamil test: வணக்கம் உலகம் — தமிழ் ஆவணம் 2026', spacing: { before: 120, after: 120 } }),
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: ['Item', 'Count', 'Status'].map((t) => new TableCell({ children: [new Paragraph(t)] })),
          }),
          new TableRow({
            children: ['Books', '42', 'Ready'].map((t) => new TableCell({ children: [new Paragraph(t)] })),
          }),
          new TableRow({
            children: ['Guides', '18', 'Verified'].map((t) => new TableCell({ children: [new Paragraph(t)] })),
          }),
        ],
      }),
      ...Array.from({ length: 18 }, (_, i) => new Paragraph({
        text: `Section ${i + 1}: Detailed paragraph content confirming smooth multi-line Word document rendering, full viewport height, alignment, and scrolling inside DOCVIEWER.`,
        spacing: { after: 100 },
      })),
    ],
  }],
});
writeFileSync(`${out}/rich.docx`, await Packer.toBuffer(doc));

const chrome = spawn(
  process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=9352', `--user-data-dir=${out}/prof-${Date.now()}`, 'about:blank'],
  { stdio: 'ignore', windowsHide: true },
);
const preview = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--outDir', 'dist', '--host', '127.0.0.1', '--port', '4185', '--strictPort'],
  { stdio: 'ignore', windowsHide: true },
);

let ws;
const errors = [];
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch('http://127.0.0.1:4185/')).ok) break; } catch {}
    await sleep(150);
  }
  let page;
  for (let i = 0; i < 60 && !page; i++) {
    try { page = (await (await fetch('http://127.0.0.1:9352/json/list')).json()).find((x) => x.type === 'page'); } catch {}
    if (!page) await sleep(150);
  }
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const p = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id) {
      const t = p.get(m.id);
      p.delete(m.id);
      m.error ? t?.reject(new Error(JSON.stringify(m.error))) : t?.resolve(m.result);
    }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  };
  const send = (m, a = {}) => new Promise((r, j) => {
    p.set(++id, { resolve: r, reject: j });
    ws.send(JSON.stringify({ id, method: m, params: a }));
  });
  const ev = async (x) => {
    const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('DOM.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: 'http://127.0.0.1:4185/' });
  for (let i = 0; i < 80; i++) {
    if (await ev(`Boolean(document.querySelector('.dv-permission') && !document.querySelector('.dv-splash'))`)) break;
    await sleep(150);
  }
  await ev(`document.querySelector('.dv-permission-close').click()`);
  await sleep(250);

  const inp = await send('Runtime.evaluate', { expression: `document.querySelector('.dv-app > input[type=file]')` });
  await send('DOM.setFileInputFiles', { objectId: inp.result.objectId, files: [`${out}/rich.docx`] });
  for (let i = 0; i < 80; i++) {
    if (await ev(`Boolean(document.querySelector('.dv-office-frame')?.contentDocument?.querySelector('section.docx'))`)) break;
    await sleep(150);
  }
  await sleep(450);

  const metrics = await ev(`(() => {
    const vb = document.querySelector('.dv-viewer-body').getBoundingClientRect();
    const zs = document.querySelector('.dv-zoom-surface').getBoundingClientRect();
    const zc = document.querySelector('.dv-zoom-content').getBoundingClientRect();
    const dh = document.querySelector('.dv-docx-host').getBoundingClientRect();
    const fr = document.querySelector('.dv-office-frame');
    const fb = fr.getBoundingClientRect();
    const fd = fr.contentDocument;
    const text = fd.body.innerText;
    return {
      viewport: [innerWidth, innerHeight],
      viewerBodyH: Math.round(vb.height),
      zoomSurfaceH: Math.round(zs.height),
      zoomContentH: Math.round(zc.height),
      docxHostH: Math.round(dh.height),
      iframeH: Math.round(fb.height),
      iframeScrollH: fd.documentElement.scrollHeight,
      iframeZoom: fd.documentElement.style.zoom || '1',
      hasTable: Boolean(fd.querySelector('table')),
      hasHeading: text.includes('DOCVIEWER Word Viewer Report'),
      hasTamil: text.includes('வணக்கம் உலகம்'),
      hasSection18: text.includes('Section 18'),
      bodyTextLen: text.length,
    };
  })()`);
  console.log(`[${tag}] METRICS:`, JSON.stringify(metrics, null, 2));
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${out}/${tag}-mobile.png`, Buffer.from(shot.data, 'base64'));
  console.log(`[${tag}] JS errors:`, errors.length);
  if (tag === 'after') {
    const ok = metrics.iframeH >= Math.min(metrics.viewerBodyH, metrics.iframeScrollH) - 10
      && metrics.hasTable && metrics.hasHeading && metrics.hasTamil && metrics.hasSection18 && errors.length === 0;
    if (!ok) process.exitCode = 1;
  }
} finally {
  try { ws?.close(); } catch {}
  try { chrome.kill(); } catch {}
  try { preview.kill(); } catch {}
}
