// Reproduces the exact Chrome DOMParser "PCDATA invalid Char value 1" bug with raw \x01 / &#1;
// inside a real .docx and verifies BOTH Word-to-PDF conversion AND Word Viewer succeed cleanly.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import JSZip from 'jszip';
import { Document, Packer, Paragraph, TextRun } from 'docx';

const out = resolve('test-results/xml-char1');
mkdirSync(out, { recursive: true });

const base = await Packer.toBuffer(new Document({
  sections: [{
    children: [
      new Paragraph({ children: [new TextRun({ text: 'DATA ANALYTICS ASSIGNMENT 2', font: 'Calibri', bold: true, size: 28 })] }),
      new Paragraph({ children: [new TextRun({ text: 'MARKER_DIRTY', font: 'Calibri', size: 24 })] }),
    ],
  }],
}));
const zip = await JSZip.loadAsync(base);
const xml = await zip.file('word/document.xml').async('string');
zip.file('word/document.xml', xml.replace('MARKER_DIRTY', 'Clean\u0001Text &#1; &#x01; Recovered'));
const dirtyPath = `${out}/DATA_ANALYTICS_ASSIGNMENT_2_dirty.docx`;
writeFileSync(dirtyPath, await zip.generateAsync({ type: 'nodebuffer' }));

const chrome = spawn(
  process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=9354', `--user-data-dir=${out}/prof-${Date.now()}`, 'about:blank'],
  { stdio: 'ignore', windowsHide: true },
);
const preview = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--outDir', 'dist', '--host', '127.0.0.1', '--port', '4187', '--strictPort'],
  { stdio: 'ignore', windowsHide: true },
);

let ws;
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch('http://127.0.0.1:4187/')).ok) break; } catch {} await sleep(150); }
  let page; for (let i = 0; i < 60 && !page; i++) { try { page = (await (await fetch('http://127.0.0.1:9354/json/list')).json()).find((x) => x.type === 'page'); } catch {} if (!page) await sleep(150); }
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const p = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { const t = p.get(m.id); p.delete(m.id); m.error ? t.reject(new Error(JSON.stringify(m.error))) : t.resolve(m.result); } };
  const send = (m, a = {}) => new Promise((r, j) => { p.set(++id, { resolve: r, reject: j }); ws.send(JSON.stringify({ id, method: m, params: a })); });
  const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  const wait = async (x, ms = 30000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ev(`Boolean(${x})`)) return; await sleep(150); } throw new Error('Timeout: ' + x); };

  await send('Page.enable'); await send('Runtime.enable'); await send('DOM.enable');
  await send('Page.navigate', { url: 'http://127.0.0.1:4187/' });
  await wait(`document.querySelector('.dv-permission') && !document.querySelector('.dv-splash')`);
  await ev(`document.querySelector('.dv-permission-close').click()`);
  await sleep(200);

  // 1. Word to PDF on dirty .docx with \x01 and &#1;
  await ev(`document.querySelectorAll('.dv-bottom button')[3].click()`);
  await wait(`document.querySelectorAll('.dv-tool-card-main').length >= 20`);
  await ev(`[...document.querySelectorAll('.dv-tool-card-main')].find(e => e.textContent.trim() === 'Word to PDF').click()`);
  await wait(`document.querySelector('.dv-workbench [data-testid="tool-files"]')`);
  const inp = await send('Runtime.evaluate', { expression: `document.querySelector('.dv-workbench [data-testid="tool-files"]')` });
  await send('DOM.setFileInputFiles', { objectId: inp.result.objectId, files: [dirtyPath] });
  await wait(`document.querySelector('.dv-workbench footer .dv-primary') && !document.querySelector('.dv-workbench footer .dv-primary').disabled`);
  await ev(`document.querySelector('.dv-workbench footer .dv-primary').click()`);
  await wait(`document.querySelector('.dv-work-results') || document.querySelector('.dv-tool-error')`, 30000);
  const okPdf = await ev(`Boolean(document.querySelector('.dv-work-results') && !document.querySelector('.dv-tool-error'))`);
  const errPdf = okPdf ? '' : await ev(`document.querySelector('.dv-tool-error')?.textContent`);
  console.log(`${okPdf ? 'PASS' : 'FAIL'} Word to PDF (dirty \\x01 + &#1; docx)${errPdf ? ' — ' + errPdf : ''}`);
  if (!okPdf) process.exitCode = 1;
  await ev(`document.querySelector('.dv-workbench header button').click()`);
  await sleep(200);

  // 2. Word Viewer on dirty .docx with \x01 and &#1;
  const vInp = await send('Runtime.evaluate', { expression: `document.querySelector('.dv-app > input[type=file]')` });
  await send('DOM.setFileInputFiles', { objectId: vInp.result.objectId, files: [dirtyPath] });
  await wait(`document.querySelector('.dv-office-frame')?.contentDocument?.querySelector('section.docx')`, 20000);
  const viewerText = await ev(`document.querySelector('.dv-office-frame').contentDocument.body.innerText`);
  const okView = viewerText.includes('DATA ANALYTICS ASSIGNMENT 2') && !viewerText.includes('PCDATA invalid Char');
  console.log(`${okView ? 'PASS' : 'FAIL'} Word Viewer (dirty \\x01 + &#1; docx) — "${viewerText.replace(/\s+/g, ' ').trim()}"`);
  if (!okView) process.exitCode = 1;
} finally {
  try { ws?.close(); } catch {}
  try { chrome.kill(); } catch {}
  try { preview.kill(); } catch {}
}
