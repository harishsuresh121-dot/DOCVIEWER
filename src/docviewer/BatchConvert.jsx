import React, { useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  X, Plus, Trash2, Play, Pause, RotateCcw, Download, FolderOpen,
  CheckCircle2, AlertCircle, Clock, Loader2, Ban, ArrowUp, ArrowDown,
} from 'lucide-react';
import { formatSize, saveBlob } from './store';
import { openPdf, pdfToWord, compressPdf, pdfImages, removeBlankPdfPages, extractPageImages, extractPageTextColors } from './pdfRender';
import { pdfItemsToText, buildXlsxFromPdfPages } from './pdfToExcel';
import { buildPptxFromPdfPages } from './pdfToPptx';
import { addWatermarkToPdf, addPageNumbersToPdf } from './pdfEnhancements';
import { officeToPdf } from './officeConvert';
import { getPref } from './prefs';
import { convertExcelToVectorPdf } from './excelToPdf';
import { imagesToPdf } from './pdfTools';
import { baseName } from './pdfOperations';

const OPERATIONS = [
  { id: 'pdf-word', label: 'PDF → Word (.docx)', accept: (n) => /\.pdf$/i.test(n) },
  { id: 'pdf-excel', label: 'PDF → Excel (.xlsx)', accept: (n) => /\.pdf$/i.test(n) },
  { id: 'pdf-ppt', label: 'PDF → PowerPoint (.pptx)', accept: (n) => /\.pdf$/i.test(n) },
  { id: 'pdf-txt', label: 'PDF → TXT (.txt)', accept: (n) => /\.pdf$/i.test(n) },
  { id: 'pdf-image', label: 'PDF → Images (PNG)', accept: (n) => /\.pdf$/i.test(n) },
  { id: 'compress', label: 'Compress PDF', accept: (n) => /\.pdf$/i.test(n) },
  { id: 'remove-blank-pages', label: 'Remove Blank Pages', accept: (n) => /\.pdf$/i.test(n) },
  { id: 'add-page-numbers', label: 'Add Page Numbers', accept: (n) => /\.pdf$/i.test(n) },
  { id: 'add-watermark', label: 'Add Watermark', accept: (n) => /\.pdf$/i.test(n) },
  { id: 'word-pdf', label: 'Word → PDF', accept: (n) => /\.(docx|doc)$/i.test(n) },
  { id: 'ppt-pdf', label: 'PowerPoint → PDF', accept: (n) => /\.(pptx|ppt)$/i.test(n) },
  { id: 'excel-pdf', label: 'Excel → PDF', accept: (n) => /\.(xlsx|xls|csv)$/i.test(n) },
  { id: 'image-pdf', label: 'Image → PDF', accept: (n) => /\.(png|jpe?g|webp|bmp)$/i.test(n) },
];

const STATUS_META = {
  waiting: { label: 'Waiting', Icon: Clock, color: '#A6A9B3' },
  processing: { label: 'Processing', Icon: Loader2, color: '#FF6500' },
  completed: { label: 'Completed', Icon: CheckCircle2, color: '#32D583' },
  failed: { label: 'Failed', Icon: AlertCircle, color: '#FF5C66' },
  cancelled: { label: 'Cancelled', Icon: Ban, color: '#F59E0B' },
  skipped: { label: 'Skipped', Icon: Ban, color: '#94A3B8' },
};

async function runSingle(op, file, opts, outStem) {
  if (op === 'pdf-word') return [{ name: `${outStem}.docx`, blob: await pdfToWord(file, () => {}, 'editable') }];
  if (op === 'pdf-txt') {
    const doc = await openPdf(file);
    try {
      const parts = [];
      for (let n = 1; n <= doc.numPages; n++) {
        const p = await doc.getPage(n);
        const c = await p.getTextContent();
        parts.push(pdfItemsToText(c.items || [], c.styles || {}));
        p.cleanup();
      }
      return [{ name: `${outStem}.txt`, blob: new Blob([parts.join('\n\n')], { type: 'text/plain;charset=utf-8' }) }];
    } finally { await doc.destroy(); }
  }
  if (op === 'pdf-excel') {
    const doc = await openPdf(file);
    try {
      const sheets = [];
      for (let n = 1; n <= doc.numPages; n++) {
        const p = await doc.getPage(n);
        const c = await p.getTextContent();
        sheets.push({ name: `Page ${n}`, items: c.items || [], styles: c.styles || {} });
        p.cleanup();
      }
      return [{ name: `${outStem}.xlsx`, blob: await buildXlsxFromPdfPages(sheets, { tablesOnly: false }) }];
    } finally { await doc.destroy(); }
  }
  if (op === 'pdf-ppt') {
    const doc = await openPdf(file);
    try {
      const pages = [];
      for (let n = 1; n <= doc.numPages; n++) {
        const p = await doc.getPage(n);
        const vp = p.getViewport({ scale: 1 });
        const c = await p.getTextContent();
        const cols = await extractPageTextColors(p);
        let ci = 0;
        const items = (c.items || []).map((it) => {
          if (!it?.str?.trim()) return it;
          const hex = cols[ci++];
          return hex && hex !== '000000'
            ? { ...it, color: [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)] }
            : it;
        });
        const images = await extractPageImages(p, 12);
        pages.push({ width: vp.width, height: vp.height, items, styles: c.styles || {}, images });
        p.cleanup();
      }
      return [{ name: `${outStem}.pptx`, blob: await buildPptxFromPdfPages(pages) }];
    } finally { await doc.destroy(); }
  }
  if (op === 'pdf-image') return await pdfImages(file, () => {}, 'png', { dpi: 150 });
  if (op === 'compress') return [{ name: `${outStem}-compressed.pdf`, blob: await compressPdf(file, opts.compression || 'recommended', () => {}) }];
  if (op === 'remove-blank-pages') return [{ name: `${outStem}-no-blanks.pdf`, blob: (await removeBlankPdfPages(file, () => {})).blob }];
  if (op === 'add-page-numbers') return [{ name: `${outStem}-numbered.pdf`, blob: await addPageNumbersToPdf(file, { position: 'bottom-center', format: 'n-of-total' }) }];
  if (op === 'add-watermark') return [{ name: `${outStem}-watermarked.pdf`, blob: await addWatermarkToPdf(file, { text: opts.watermarkText || 'CONFIDENTIAL', opacity: 0.22, rotation: 45 }) }];
  if (op === 'word-pdf' || op === 'ppt-pdf') return [{ name: `${outStem}.pdf`, blob: await officeToPdf(file, () => {}, { fontMode: getPref('fontMode') || 'compatible' }) }];
  if (op === 'excel-pdf') return [{ name: `${outStem}.pdf`, blob: (await convertExcelToVectorPdf(await file.arrayBuffer(), { fontMode: getPref('fontMode') || 'compatible' })).blob }];
  if (op === 'image-pdf') return [{ name: `${outStem}.pdf`, blob: await imagesToPdf([file], outStem, { pageSize: 'a4', layout: 'fit', quality: 'high' }) }];
  throw new Error('Unsupported batch operation.');
}

export default function BatchConvert({ library = [], onSave, onClose }) {
  const [op, setOp] = useState('pdf-word');
  const [jobs, setJobs] = useState([]);
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [showLib, setShowLib] = useState(false);
  const [prefix, setPrefix] = useState('');
  const [suffix, setSuffix] = useState('');
  const [compression, setCompression] = useState('recommended');
  const [watermarkText, setWatermarkText] = useState('CONFIDENTIAL');
  const [durationMs, setDurationMs] = useState(0);
  const cancelRef = useRef(false);
  const pausedRef = useRef(false);
  const fileInputRef = useRef(null);

  const currentOp = OPERATIONS.find((o) => o.id === op) || OPERATIONS[0];

  const addFiles = (list) => {
    const arr = Array.from(list || []).filter(Boolean);
    if (!arr.length) return;
    setJobs((prev) => [
      ...prev,
      ...arr.map((file) => ({
        id: crypto.randomUUID(),
        file,
        status: currentOp.accept(file.name) ? 'waiting' : 'skipped',
        error: currentOp.accept(file.name) ? '' : 'Incompatible format for selected operation',
        outputs: [],
      })),
    ]);
  };

  const changeOp = (nextOp) => {
    setOp(nextOp);
    const def = OPERATIONS.find((o) => o.id === nextOp);
    setJobs((prev) => prev.map((j) => ({
      ...j,
      status: def?.accept(j.file.name) ? 'waiting' : 'skipped',
      error: def?.accept(j.file.name) ? '' : 'Incompatible format for selected operation',
      outputs: [],
    })));
  };

  const move = (idx, dir) => setJobs((prev) => {
    const next = [...prev];
    const target = idx + dir;
    if (target < 0 || target >= next.length) return prev;
    [next[idx], next[target]] = [next[target], next[idx]];
    return next;
  });

  const startQueue = async (onlyFailed = false) => {
    cancelRef.current = false;
    pausedRef.current = false;
    setPaused(false);
    setRunning(true);
    const started = performance.now();
    const list = jobs.map((j) => ({ ...j }));

    for (let i = 0; i < list.length; i++) {
      const job = list[i];
      if (cancelRef.current) {
        if (job.status === 'waiting' || (onlyFailed && job.status === 'failed')) {
          setJobs((prev) => prev.map((x) => (x.id === job.id ? { ...x, status: 'cancelled' } : x)));
        }
        continue;
      }
      while (pausedRef.current && !cancelRef.current) {
        await new Promise((r) => setTimeout(r, 150));
      }
      if (cancelRef.current) break;

      if (!currentOp.accept(job.file.name)) continue;
      if (onlyFailed ? job.status !== 'failed' : job.status === 'completed') continue;

      setJobs((prev) => prev.map((x) => (x.id === job.id ? { ...x, status: 'processing', error: '' } : x)));
      const outStem = `${prefix}${baseName(job.file.name)}${suffix}`;
      try {
        const outputs = await runSingle(op, job.file, { compression, watermarkText }, outStem);
        for (const out of outputs) {
          if (onSave) await onSave(out);
        }
        setJobs((prev) => prev.map((x) => (x.id === job.id ? { ...x, status: 'completed', outputs, error: '' } : x)));
      } catch (err) {
        setJobs((prev) => prev.map((x) => (x.id === job.id ? { ...x, status: 'failed', error: err?.message || 'Conversion failed' } : x)));
      }
    }
    setDurationMs(performance.now() - started);
    setRunning(false);
    setPaused(false);
  };

  const compatibleCount = jobs.filter((j) => currentOp.accept(j.file.name)).length;
  const unsupportedCount = jobs.length - compatibleCount;
  const completedJobs = jobs.filter((j) => j.status === 'completed');
  const failedCount = jobs.filter((j) => j.status === 'failed').length;
  const totalBytes = jobs.reduce((s, j) => s + (j.file?.size || 0), 0);
  const allOutputs = completedJobs.flatMap((j) => j.outputs || []);

  const downloadZip = async () => {
    const zip = new JSZip();
    const used = new Map();
    for (const out of allOutputs) {
      const count = used.get(out.name) || 0;
      used.set(out.name, count + 1);
      const safeName = count === 0 ? out.name : out.name.replace(/(\.[^.]+)$/, ` (${count})$1`);
      zip.file(safeName, await out.blob.arrayBuffer());
    }
    await saveBlob(await zip.generateAsync({ type: 'blob' }), `DOCVIEWER-batch-${op}.zip`);
  };

  return (
    <div className="dv-workbench" role="dialog" aria-modal="true" aria-label="Batch Convert">
      <header>
        <div>
          <small>DOCVIEWER · 100% OFFLINE</small>
          <h1>Batch Convert</h1>
        </div>
        <button aria-label="Close" disabled={running} onClick={onClose}><X /></button>
      </header>
      <main>
        <p className="dv-work-local">All selected files are processed sequentially on this device without uploading anything.</p>

        <div className="dv-work-options">
          <label className="dv-field">
            Operation
            <select value={op} disabled={running} onChange={(e) => changeOp(e.target.value)}>
              {OPERATIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
          <label className="dv-field">
            Filename prefix
            <input value={prefix} disabled={running} onChange={(e) => setPrefix(e.target.value)} placeholder="Optional" maxLength={40} />
          </label>
          <label className="dv-field">
            Filename suffix
            <input value={suffix} disabled={running} onChange={(e) => setSuffix(e.target.value)} placeholder="Optional" maxLength={40} />
          </label>
          {op === 'compress' && (
            <label className="dv-field">
              Compression
              <select value={compression} disabled={running} onChange={(e) => setCompression(e.target.value)}>
                <option value="lossless">Lossless (keeps text)</option>
                <option value="high">High Quality</option>
                <option value="recommended">Balanced</option>
                <option value="extreme">Extreme</option>
              </select>
            </label>
          )}
          {op === 'add-watermark' && (
            <label className="dv-field">
              Watermark text
              <input value={watermarkText} disabled={running} onChange={(e) => setWatermarkText(e.target.value)} maxLength={60} />
            </label>
          )}
        </div>

        <div className="dv-work-row">
          <button type="button" className="dv-primary" disabled={running} onClick={() => fileInputRef.current?.click()}>
            <Plus size={18} /> Add files
          </button>
          <button type="button" className="dv-secondary" disabled={running} onClick={() => setShowLib((v) => !v)}>
            <FolderOpen size={18} /> From My Files
          </button>
          <input ref={fileInputRef} type="file" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
        </div>

        {showLib && (
          <div className="dv-work-library">
            {library.map((f) => (
              <button key={f.id} type="button" onClick={() => addFiles([new File([f.blob], f.name, { type: f.blob.type })])}>
                {f.name}
              </button>
            ))}
            {!library.length && <p>No files in My Files yet.</p>}
          </div>
        )}

        {jobs.length > 0 && (
          <div className="dv-sheet-note" style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <span>Selected: <strong>{jobs.length}</strong> · Compatible: <strong>{compatibleCount}</strong> · Skipped: <strong>{unsupportedCount}</strong></span>
            <span>Total: <strong>{formatSize(totalBytes)}</strong>{durationMs > 0 ? ` · ${(durationMs / 1000).toFixed(1)}s` : ''}</span>
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {jobs.map((job, i) => {
            const meta = STATUS_META[job.status] || STATUS_META.waiting;
            const StatusIcon = meta.Icon;
            return (
              <div className="dv-work-file" key={job.id}>
                <StatusIcon size={18} color={meta.color} />
                <div>
                  <strong>{job.file.name}</strong>
                  <small>{formatSize(job.file.size)} · {meta.label}{job.error ? ` — ${job.error}` : ''}</small>
                </div>
                <div className="dv-work-file-actions">
                  {!running && (
                    <>
                      <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={15} /></button>
                      <button type="button" aria-label="Move down" disabled={i === jobs.length - 1} onClick={() => move(i, 1)}><ArrowDown size={15} /></button>
                      {job.outputs?.[0] && (
                        <button type="button" aria-label="Download" onClick={() => saveBlob(job.outputs[0].blob, job.outputs[0].name)}>
                          <Download size={15} />
                        </button>
                      )}
                      <button type="button" aria-label="Remove" onClick={() => setJobs((prev) => prev.filter((x) => x.id !== job.id))}>
                        <Trash2 size={15} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {allOutputs.length > 0 && !running && (
          <div className="dv-work-row" style={{ marginTop: 12 }}>
            <button type="button" className="dv-primary" onClick={downloadZip}>
              <Download size={17} /> Download All as ZIP ({allOutputs.length})
            </button>
            {failedCount > 0 && (
              <button type="button" className="dv-secondary" onClick={() => startQueue(true)}>
                <RotateCcw size={17} /> Retry Failed ({failedCount})
              </button>
            )}
            <button type="button" className="dv-secondary" onClick={() => setJobs((prev) => prev.filter((j) => j.status !== 'completed'))}>
              Clear Completed
            </button>
          </div>
        )}
      </main>
      <footer>
        {running ? (
          <div className="dv-work-row" style={{ width: '100%' }}>
            <button type="button" className="dv-secondary" style={{ flex: 1 }} onClick={() => { pausedRef.current = !pausedRef.current; setPaused(pausedRef.current); }}>
              {paused ? <><Play size={17} /> Resume</> : <><Pause size={17} /> Pause</>}
            </button>
            <button type="button" className="dv-primary" style={{ flex: 1, background: '#FF5C66' }} onClick={() => { cancelRef.current = true; }}>
              Cancel All
            </button>
          </div>
        ) : (
          <button type="button" className="dv-primary" disabled={compatibleCount === 0} onClick={() => startQueue(false)}>
            <Play size={17} /> Start Batch ({compatibleCount} {compatibleCount === 1 ? 'file' : 'files'})
          </button>
        )}
      </footer>
    </div>
  );
}
