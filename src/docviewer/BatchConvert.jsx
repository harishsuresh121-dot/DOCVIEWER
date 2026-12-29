import React, { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  X, Plus, Trash2, Play, Pause, RotateCcw, Download, FolderOpen,
  CheckCircle2, AlertCircle, Clock, Loader2, Ban, ArrowUp, ArrowDown,
} from 'lucide-react';
import { formatSize, saveBlob, saveDraftRecord, loadDraftRecord, deleteDraftRecord } from './store';
import { openPdf, pdfToWord, compressPdf, pdfImages, removeBlankPdfPages, extractPageImages, extractPageTextColors } from './pdfRender';
import { pdfItemsToText, buildXlsxFromPdfPages } from './pdfToExcel';
import { buildPptxFromPdfPages } from './pdfToPptx';
import { addWatermarkToPdf, addPageNumbersToPdf } from './pdfEnhancements';
import { officeToPdf } from './officeConvert';
import { getPref } from './prefs';
import { convertExcelToVectorPdf } from './excelToPdf';
import { imagesToPdf } from './pdfTools';
import { baseName } from './pdfOperations';
import { runAdaptiveQueue, computeSummary, resolveConflictName } from './batchQueue';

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

const SESSION_KEY = 'batch-session';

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

function opAccepts(opId, name) {
  const def = OPERATIONS.find((o) => o.id === opId) || OPERATIONS[0];
  return def.accept(name);
}

export default function BatchConvert({ library = [], onSave, onClose }) {
  const [op, setOp] = useState('pdf-word');
  const [jobs, setJobsState] = useState([]);
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [showLib, setShowLib] = useState(false);
  const [prefix, setPrefix] = useState('');
  const [suffix, setSuffix] = useState('');
  const [compression, setCompression] = useState('recommended');
  const [watermarkText, setWatermarkText] = useState('CONFIDENTIAL');
  const [durationMs, setDurationMs] = useState(0);
  const [summary, setSummary] = useState(null);
  const [notice, setNotice] = useState('');
  const [concurrency, setConcurrency] = useState(0);
  const [recoveredCount, setRecoveredCount] = useState(0);
  const jobsRef = useRef([]);
  const queueRef = useRef(null);
  const fileInputRef = useRef(null);
  const usedNamesRef = useRef(new Set());
  const libraryRef = useRef(library);
  libraryRef.current = library;
  const busyRef = useRef(false);
  busyRef.current = running;

  const currentOp = useMemo(() => OPERATIONS.find((o) => o.id === op) || OPERATIONS[0], [op]);

  const setJobs = (updater) => {
    setJobsState((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      jobsRef.current = next;
      return next;
    });
  };

  // Restore interrupted/queued batch session on mount.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const record = await loadDraftRecord(SESSION_KEY);
        const data = record?.data;
        if (!alive || !data || !Array.isArray(data.jobs) || !data.jobs.length) return;
        let interrupted = 0;
        const restored = data.jobs.map((job) => {
          if (job.status === 'processing') {
            interrupted += 1;
            return { ...job, status: 'waiting', error: '' };
          }
          return job;
        });
        const restoredOp = OPERATIONS.some((o) => o.id === data.op) ? data.op : 'pdf-word';
        setOp(restoredOp);
        if (typeof data.prefix === 'string') setPrefix(data.prefix);
        if (typeof data.suffix === 'string') setSuffix(data.suffix);
        if (typeof data.compression === 'string') setCompression(data.compression);
        if (typeof data.watermarkText === 'string') setWatermarkText(data.watermarkText);
        setJobs(restored);
        if (interrupted > 0) {
          setRecoveredCount(interrupted);
          setNotice(`${interrupted} interrupted job${interrupted === 1 ? ' was' : 's were'} restored from the last session. Review and press Start Batch to continue.`);
        } else {
          setRecoveredCount(restored.filter((j) => j.status === 'waiting').length);
          setNotice('Previous unfinished batch queue restored.');
        }
      } catch { /* no saved session or storage unavailable */ }
    })();
    return () => { alive = false; };
  }, []);

  // Persist unfinished queue state (not while a run is actively managed in-memory).
  useEffect(() => {
    if (running) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      if (cancelled || busyRef.current) return;
      try {
        const hasWork = jobs.some((j) => j.compatible && (j.status === 'waiting' || j.status === 'failed'));
        if (hasWork) {
          await saveDraftRecord(SESSION_KEY, {
            interrupted: false,
            op, prefix, suffix, compression, watermarkText, jobs,
          });
        } else if (!jobs.length) {
          await deleteDraftRecord(SESSION_KEY);
        }
      } catch { /* storage full / unavailable */ }
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [jobs, op, prefix, suffix, compression, watermarkText, running]);

  const addFiles = (list) => {
    const arr = Array.from(list || []).filter(Boolean);
    if (!arr.length) return;
    setSummary(null);
    setNotice('');
    setJobs((prev) => [
      ...prev,
      ...arr.map((file) => {
        const compatible = currentOp.accept(file.name);
        return {
          id: crypto.randomUUID(),
          file,
          compatible,
          status: compatible ? 'waiting' : 'skipped',
          error: compatible ? '' : 'Incompatible format for selected operation',
          outputs: [],
        };
      }),
    ]);
  };

  const changeOp = (nextOp) => {
    setOp(nextOp);
    setSummary(null);
    setJobs((prev) => prev.map((j) => {
      const compatible = opAccepts(nextOp, j.file.name);
      const keepDone = j.status === 'completed' && compatible;
      return {
        ...j,
        compatible,
        status: keepDone ? 'completed' : compatible ? 'waiting' : 'skipped',
        error: compatible ? '' : 'Incompatible format for selected operation',
        outputs: keepDone ? j.outputs : [],
      };
    }));
  };

  const move = (idx, dir) => setJobs((prev) => {
    const next = [...prev];
    const target = idx + dir;
    if (target < 0 || target >= next.length) return next;
    [next[idx], next[target]] = [next[target], next[idx]];
    return next;
  });

  const startQueue = async (onlyFailed = false) => {
    if (queueRef.current) return;
    setNotice('');
    setSummary(null);
    setRecoveredCount(0);
    const initial = jobsRef.current.map((j) => {
      if (!onlyFailed) {
        if (j.compatible && (j.status === 'cancelled' || j.status === 'failed')) return { ...j, status: 'waiting', error: '', outputs: [] };
        return j;
      }
      return j;
    });
    setJobs(initial);
    setRunning(true);
    setPaused(false);
    setDurationMs(0);
    const startedAt = performance.now();
    const usedNames = new Set(libraryRef.current.map((f) => f.name));
    usedNamesRef.current = usedNames;
    const effectiveOp = op;
    const opts = { compression, watermarkText };

    // Mark session as interrupted until this run finishes cleanly.
    try {
      await saveDraftRecord(SESSION_KEY, { interrupted: true, op, prefix, suffix, compression, watermarkText, jobs: initial });
    } catch { /* ignore */ }

    const queue = runAdaptiveQueue({
      jobs: initial,
      onlyFailed,
      worker: (job) => {
        const outStem = `${prefix}${baseName(job.file.name)}${suffix}`;
        return runSingle(effectiveOp, job.file, opts, outStem);
      },
      resolveNames: (outputs) => outputs.map((out) => {
        const unique = resolveConflictName(out.name, usedNames);
        usedNames.add(unique);
        return { ...out, name: unique };
      }),
      onOutputs: async (outputs) => {
        for (const out of outputs) {
          if (onSave) await onSave(out);
        }
      },
      onJobUpdate: (updated) => {
        setJobs((prev) => prev.map((j) => (j.id === updated.id ? { ...j, ...updated } : j)));
      },
      onProgress: (_summary, limit) => {
        setConcurrency(limit);
      },
    });
    queueRef.current = queue;

    const { jobs: finalJobs, summary: finalSummary } = await queue.done;
    queueRef.current = null;
    const elapsed = performance.now() - startedAt;
    setJobs(finalJobs);
    setDurationMs(elapsed);
    setSummary(finalSummary);
    setRunning(false);
    setPaused(false);
    setConcurrency(0);

    try {
      const stillPending = finalJobs.some((j) => j.compatible && (j.status === 'waiting' || j.status === 'failed'));
      if (stillPending) {
        await saveDraftRecord(SESSION_KEY, { interrupted: false, op, prefix, suffix, compression, watermarkText, jobs: finalJobs });
      } else {
        await deleteDraftRecord(SESSION_KEY);
      }
    } catch { /* ignore */ }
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
          <small>DOCVIEWER • 100% OFFLINE</small>
          <h1>Batch Convert</h1>
        </div>
        <button aria-label="Close" disabled={running} onClick={onClose}><X /></button>
      </header>
      <main>
        <p className="dv-work-local">All selected files are processed on this device without uploading anything. Up to 4 files run concurrently with automatic pacing; slow or failing jobs reduce concurrency automatically.</p>

        {notice && <div className="dv-compare-warn" role="status">{notice}</div>}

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
                <option value="low">Low compression (Best quality)</option>
                <option value="recommended">Balanced</option>
                <option value="high">High compression</option>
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
            <span>Selected: <strong>{jobs.length}</strong> • Compatible: <strong>{compatibleCount}</strong> • Skipped: <strong>{unsupportedCount}</strong></span>
            <span>Total: <strong>{formatSize(totalBytes)}</strong>{durationMs > 0 ? ` • ${(durationMs / 1000).toFixed(1)}s` : ''}{running && concurrency ? ` • Workers: ${concurrency}` : ''}</span>
          </div>
        )}

        {summary && !running && (
          <div className="dv-compare-warn" role="status" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
            <strong>Batch summary: {summary.completed} completed, {summary.failed} failed, {summary.cancelled} cancelled, {summary.skipped} skipped</strong>
            <small>
              Duration {(summary.durationMs / 1000).toFixed(2)}s • {summary.totalOutputs} output file{summary.totalOutputs === 1 ? '' : 's'} ({formatSize(summary.outputBytes)}) from {formatSize(summary.inputBytes)}
              {summary.completed > 0 ? ` • avg ${(summary.durationMs / summary.completed).toFixed(0)} ms/file` : ''}
              {recoveredCount > 0 ? ` • includes ${recoveredCount} recovered job${recoveredCount === 1 ? '' : 's'}` : ''}
            </small>
            {summary.failed > 0 && <small>Failed jobs keep the queue alive; use Retry Failed to run only those files again.</small>}
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {jobs.map((job, i) => {
            const meta = STATUS_META[job.status] || STATUS_META.waiting;
            const StatusIcon = meta.Icon;
            const canCancel = running && (job.status === 'processing' || job.status === 'waiting');
            return (
              <div className="dv-work-file" key={job.id}>
                <StatusIcon size={18} color={meta.color} />
                <div>
                  <strong>{job.file.name}</strong>
                  <small>{formatSize(job.file.size)} • {meta.label}{job.error ? ` — ${job.error}` : ''}{job.outputs?.[0] && job.outputs[0].name !== job.file.name ? ` → ${job.outputs.map((o) => o.name).join(', ')}` : ''}</small>
                </div>
                <div className="dv-work-file-actions">
                  {canCancel && (
                    <button
                      type="button"
                      aria-label={`Cancel ${job.file.name}`}
                      title="Cancel this file"
                      onClick={() => {
                        queueRef.current?.cancelJob(job.id);
                        if (job.status === 'waiting') {
                          setJobs((prev) => prev.map((x) => (x.id === job.id ? { ...x, status: 'cancelled', error: 'Cancelled' } : x)));
                        }
                      }}
                    >
                      <Ban size={15} />
                    </button>
                  )}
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
            <button
              type="button"
              className="dv-secondary"
              style={{ flex: 1 }}
              onClick={() => {
                const q = queueRef.current;
                if (!q) return;
                if (q.isPaused()) {
                  q.resume();
                  setPaused(false);
                } else {
                  q.pause();
                  setPaused(true);
                }
              }}
            >
              {paused ? <><Play size={17} /> Resume</> : <><Pause size={17} /> Pause</>}
            </button>
            <button
              type="button"
              className="dv-primary"
              style={{ flex: 1, background: '#FF5C66' }}
              onClick={() => {
                queueRef.current?.cancelAll();
                setJobs((prev) => prev.map((j) => (j.status === 'waiting' ? { ...j, status: 'cancelled', error: 'Cancelled' } : j)));
              }}
            >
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
