// Headless Chrome E2E verification of clickable hyperlinks in TXT, PDF, XLSX, and DOCX viewers.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { PDFDocument, PDFName, PDFString, rgb } from 'pdf-lib';
import * as XLSX from 'xlsx';
import { Document, ExternalHyperlink, Packer, Paragraph, TextRun } from 'docx';

const out = resolve('test-results/hyperlinks');
mkdirSync(out, { recursive: true });

// 1. TXT with real links + ordinary numbers
writeFileSync(
  `${out}/links.txt`,
  [
    'Visit https://youtu.be/dQw4w9WgXcQ for video.',
    'WhatsApp: https://wa.me/919876543210',
    'Email: support@example.com',
    'Call: tel:+919876543210',
    'Invoice amount: 12500.50 Account: 9876543210',
  ].join('\n'),
);

// 2. PDF with real URI Link Annotation
const pdf = await PDFDocument.create();
const p1 = pdf.addPage([595.28, 841.89]);
p1.drawText('Open YouTube Link', { x: 50, y: 760, size: 16, color: rgb(0.11, 0.3, 0.85) });
const linkAnnot = pdf.context.obj({
  Type: 'Annot',
  Subtype: 'Link',
  Rect: [50, 750, 220, 780],
  Border: [0, 0, 0],
  A: {
    Type: 'Action',
    S: 'URI',
    URI: PDFString.of('https://www.youtube.com/watch?v=test123'),
  },
});
p1.node.set(PDFName.of('Annots'), pdf.context.obj([pdf.context.register(linkAnnot)]));
writeFileSync(`${out}/links.pdf`, await pdf.save());

// 3. XLSX with native hyperlink + internal sheet link
const wb = XLSX.utils.book_new();
const ws1 = XLSX.utils.aoa_to_sheet([['GitHub Repo', 'Jump Sheet', 'Plain']]);
ws1.A1.l = { Target: 'https://github.com/harishsuresh121-dot/DOCVIEWER' };
ws1.B1.f = '=HYPERLINK("#\'Target\'!A1","Go Target")';
ws1.C1.v = '1234.56';
ws1.C1.w = '1234.56';
XLSX.utils.book_append_sheet(wb, ws1, 'Links');
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Arrived at Target Sheet']]), 'Target');
XLSX.writeFile(wb, `${out}/links.xlsx`);

// 4. DOCX with embedded ExternalHyperlink + plain-text URL
const docx = new Document({
  sections: [{
    children: [
      new Paragraph({
        children: [
          new TextRun('Official repo: '),
          new ExternalHyperlink({
            link: 'https://github.com/harishsuresh121-dot/DOCVIEWER',
            children: [new TextRun({ text: 'DOCVIEWER GitHub', style: 'Hyperlink' })],
          }),
        ],
      }),
      new Paragraph({ text: 'Maps link: https://maps.app.goo.gl/test123' }),
    ],
  }],
});
writeFileSync(`${out}/links.docx`, await Packer.toBuffer(docx));

const chrome = spawn(
  process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=9358', `--user-data-dir=${out}/prof-${Date.now()}`, 'about:blank'],
  { stdio: 'ignore', windowsHide: true },
);
const preview = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--outDir', 'dist', '--host', '127.0.0.1', '--port', '4191', '--strictPort'],
  { stdio: 'ignore', windowsHide: true },
);

let wsConn;
const errors = [];
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch('http://127.0.0.1:4191/')).ok) break; } catch {} await sleep(150); }
  let page; for (let i = 0; i < 60 && !page; i++) { try { page = (await (await fetch('http://127.0.0.1:9358/json/list')).json()).find((x) => x.type === 'page'); } catch {} if (!page) await sleep(150); }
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
  const openFile = async (filePath) => {
    const r = await send('Runtime.evaluate', { expression: `document.querySelector('.dv-app > input[type=file]')` });
    await send('DOM.setFileInputFiles', { objectId: r.result.objectId, files: [filePath] });
  };
  const closeViewer = async () => {
    await ev(`document.querySelector('.dv-viewer-header button[aria-label="Close preview"]').click()`);
    await sleep(180);
  };

  await send('Page.enable'); await send('Runtime.enable'); await send('DOM.enable');
  await send('Page.navigate', { url: 'http://127.0.0.1:4191/' });
  await wait(`document.querySelector('.dv-permission') && !document.querySelector('.dv-splash')`);
  await ev(`document.querySelector('.dv-permission-close').click()`);
  await sleep(200);

  // TEST 1: TXT links
  await openFile(`${out}/links.txt`);
  await wait(`document.querySelectorAll('.dv-text-preview a.dv-auto-link').length === 4`);
  const txtHrefs = await ev(`[...document.querySelectorAll('.dv-text-preview a.dv-auto-link')].map(a => a.getAttribute('href'))`);
  console.log('PASS TXT links:', JSON.stringify(txtHrefs));
  await closeViewer();

  // TEST 2: PDF link annotation layer
  await openFile(`${out}/links.pdf`);
  await wait(`document.querySelectorAll('a.dv-pdf-link').length === 1`);
  const pdfHref = await ev(`document.querySelector('a.dv-pdf-link').getAttribute('href')`);
  console.log('PASS PDF link annotation:', pdfHref);
  await closeViewer();

  // TEST 3: XLSX external + internal sheet jump
  await openFile(`${out}/links.xlsx`);
  await wait(`document.querySelectorAll('.dv-cell-link').length === 2`);
  await ev(`[...document.querySelectorAll('.dv-cell-link')].find(b => b.textContent.includes('Jump Sheet')).click()`);
  await wait(`document.querySelector('.dv-xlsx-table').innerText.includes('Arrived at Target Sheet')`);
  console.log('PASS XLSX external link + internal sheet jump');
  await closeViewer();

  // TEST 4: DOCX embedded + auto-detected plain-text links + context menu sheet
  await openFile(`${out}/links.docx`);
  await wait(`document.querySelector('.dv-office-frame')?.contentDocument?.querySelectorAll('a[href]').length >= 2`);
  const docxLinks = await ev(`[...document.querySelector('.dv-office-frame').contentDocument.querySelectorAll('a[href]')].map(a => a.getAttribute('href'))`);
  console.log('PASS DOCX embedded + auto links:', JSON.stringify(docxLinks));

  // Trigger context menu on GitHub link to verify Link Actions Sheet
  await ev(`document.querySelector('.dv-office-frame').contentDocument.querySelector('a[href*="github"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
  await wait(`document.querySelector('[aria-label="Link actions"]')`);
  const sheetTitle = await ev(`document.querySelector('[aria-label="Link actions"] h2').textContent`);
  console.log('PASS Link actions sheet:', sheetTitle);
  if (errors.length) throw new Error(`JS errors: ${errors.join(' | ')}`);
  console.log('ALL HYPERLINK BROWSER E2E TESTS PASSED (0 JS errors)');
} finally {
  try { wsConn?.close(); } catch {}
  try { chrome.kill(); } catch {}
  try { preview.kill(); } catch {}
}
