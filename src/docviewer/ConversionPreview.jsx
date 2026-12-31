import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, CheckCircle2, AlertTriangle, ChevronDown } from 'lucide-react';
import { formatSize } from './store';
import { openPdf, renderPage } from './pdfRender';
import SpreadsheetViewer, { buildSheetModel } from './SpreadsheetViewer';
import ZipViewer from './ZipViewer';

function PdfPageCanvas({ blob, pageNumber, onMeta }) {
  const ref = useRef(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!blob) return undefined;
    let alive = true;
    let doc;
    setError('');
    openPdf(blob)
      .then(async (loaded) => {
        doc = loaded;
        const total = doc.numPages;
        const safePage = Math.max(1, Math.min(total, pageNumber));
        const { canvas, width, height } = await renderPage(doc, safePage, 1.0);
        if (!alive) {
          canvas.width = canvas.height = 0;
          return;
        }
        onMeta?.({ pages: total, width: Math.round(width), height: Math.round(height) });
        if (ref.current) {
          ref.current.width = canvas.width;
          ref.current.height = canvas.height;
          ref.current.getContext('2d').drawImage(canvas, 0, 0);
        }
        canvas.width = canvas.height = 0;
      })
      .catch(() => {
        if (alive) setError('Preview unavailable');
      });
    return () => {
      alive = false;
      doc?.destroy();
    };
  }, [blob, pageNumber]);

  if (error) return <p className="dv-compare-note">{error}</p>;
  return <canvas ref={ref} className="dv-compare-canvas" />;
}

function ImagePreview({ blob }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!blob) return undefined;
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [blob]);
  return url ? <img src={url} alt="" className="dv-compare-canvas" /> : null;
}

function DocxPreview({ blob }) {
  const hostRef = useRef(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!blob || !hostRef.current) return undefined;
    let alive = true;
    const host = hostRef.current;
    host.replaceChildren();
    setError('');
    Promise.all([import('docx-preview'), blob.arrayBuffer()])
      .then(async ([{ renderAsync }, data]) => {
        if (!alive) return;
        const frame = document.createElement('iframe');
        frame.setAttribute('sandbox', 'allow-same-origin');
        frame.style.cssText = 'width:100%;height:420px;border:0;border-radius:6px;background:#fff;display:block';
        host.replaceChildren(frame);
        const doc = frame.contentDocument;
        doc.open();
        doc.write('<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:#e8e9ec;}</style></head><body></body></html>');
        doc.close();
        await renderAsync(data, doc.body, doc.body, {
          className: 'docx',
          inWrapper: false,
          renderHeaders: true,
          renderFooters: true,
          useBase64URL: true,
        });
        const firstPage = doc.querySelector('section.docx');
        if (firstPage && host.clientWidth) {
          const natural = firstPage.getBoundingClientRect().width || 816;
          if (natural > host.clientWidth + 2) {
            doc.documentElement.style.zoom = String(host.clientWidth / natural);
          }
        }
      })
      .catch(() => {
        if (alive) setError('DOCX preview unavailable');
      });
    return () => { alive = false; };
  }, [blob]);

  if (error) return <p className="dv-compare-note">{error}</p>;
  return <div ref={hostRef} className="dv-compare-docx" />;
}

function PptxPreview({ blob }) {
  const hostRef = useRef(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!blob || !hostRef.current) return undefined;
    let alive = true;
    const host = hostRef.current;
    host.replaceChildren();
    setError('');
    Promise.all([import('pptx-preview'), blob.arrayBuffer()])
      .then(async ([{ init }, data]) => {
        if (!alive) return;
        const w = Math.max(280, host.clientWidth || 340);
        const preview = init(host, { width: w, height: Math.round(w * 0.72), mode: 'list' });
        await preview.preview(data);
      })
      .catch(() => {
        if (alive) setError('PPTX preview unavailable');
      });
    return () => { alive = false; host.replaceChildren(); };
  }, [blob]);
  if (error) return <p className="dv-compare-note">{error}</p>;
  return <div ref={hostRef} className="dv-compare-pptx" style={{ maxHeight: 420, overflow: 'auto', borderRadius: 6, background: '#fff' }} />;
}

function XlsxPreview({ blob }) {
  const [sheets, setSheets] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!blob) return undefined;
    let alive = true;
    setError('');
    setSheets(null);
    Promise.all([import('xlsx'), blob.arrayBuffer()])
      .then(([XLSX, data]) => {
        if (!alive) return;
        const workbook = XLSX.read(data, { type: 'array', cellStyles: true, cellDates: true });
        const built = workbook.SheetNames.map((name) => ({
          name,
          ...buildSheetModel(workbook.Sheets[name], XLSX),
        }));
        setSheets(built);
      })
      .catch(() => { if (alive) setError('Spreadsheet preview unavailable'); });
    return () => { alive = false; };
  }, [blob]);
  if (error) return <p className="dv-compare-note">{error}</p>;
  if (!sheets) return <p className="dv-compare-note">Loading preview…</p>;
  return <div style={{ maxHeight: 400, overflow: 'auto', borderRadius: 6, background: '#fff' }}><SpreadsheetViewer sheets={sheets} /></div>;
}

function TextPreview({ blob }) {
  const [content, setContent] = useState('');
  useEffect(() => {
    if (!blob) return undefined;
    let alive = true;
    blob.text().then((t) => { if (alive) setContent(t.slice(0, 20000)); }).catch(() => {});
    return () => { alive = false; };
  }, [blob]);
  return <pre className="dv-compare-text" style={{ margin: 0, maxHeight: 360, overflow: 'auto', padding: 12, borderRadius: 6, background: 'var(--surface-2)', fontSize: 12, whiteSpace: 'pre-wrap' }}>{content || '(Empty text file)'}</pre>;
}

function renderPreviewByName(name, blob, page, onMeta) {
  const lower = String(name || '').toLowerCase();
  const type = blob?.type || '';
  if (/\.pdf$/i.test(lower) || type === 'application/pdf') return <PdfPageCanvas blob={blob} pageNumber={page} onMeta={onMeta} />;
  if (/\.docx$/i.test(lower) || type.includes('wordprocessingml')) return <DocxPreview blob={blob} />;
  if (/\.pptx$/i.test(lower) || type.includes('presentationml')) return <PptxPreview blob={blob} />;
  if (/\.(xlsx?|csv)$/i.test(lower) || type.includes('spreadsheetml')) return <XlsxPreview blob={blob} />;
  if (/\.(txt|md|html?|rtf)$/i.test(lower) || type.startsWith('text/')) return <TextPreview blob={blob} />;
  if (/\.zip$/i.test(lower) || type === 'application/zip') return <ZipViewer blob={blob} fileName={name} />;
  if (/^image\//.test(type) || /\.(png|jpe?g|webp|bmp|gif)$/i.test(lower)) return <ImagePreview blob={blob} />;
  return <p className="dv-compare-note">Preview not available for this format.</p>;
}

export default function ConversionPreview({ originalFile, outputResult, durationMs, fontReport, validation }) {
  const [tab, setTab] = useState('after');
  const [page, setPage] = useState(1);
  const [origMeta, setOrigMeta] = useState(null);
  const [outMeta, setOutMeta] = useState(null);

  if (!originalFile || !outputResult?.blob) return null;

  const isOrigPdf = /\.pdf$/i.test(originalFile.name) || originalFile.type === 'application/pdf';
  const isOutPdf = /\.pdf$/i.test(outputResult.name) || outputResult.blob.type === 'application/pdf';
  const canSyncPages = isOrigPdf && isOutPdf;
  const maxPages = Math.max(origMeta?.pages || 1, outMeta?.pages || 1);
  const hasDetails = Boolean(fontReport?.records?.length || fontReport?.missing?.length || validation?.warnings?.length);

  return (
    <section className="dv-compare" aria-label="Before and after comparison">
      <div className="dv-compare-meta">
        <div>
          <small>Original</small>
          <strong>{formatSize(originalFile.size)}</strong>
          {origMeta && <span>{origMeta.pages} pg · {origMeta.width}×{origMeta.height}pt</span>}
        </div>
        <div>
          <small>Converted</small>
          <strong>{formatSize(outputResult.blob.size)}</strong>
          {outMeta && <span>{outMeta.pages} pg · {outMeta.width}×{outMeta.height}pt</span>}
        </div>
        <div>
          <small>Time</small>
          <strong>{durationMs >= 1000 ? `${(durationMs / 1000).toFixed(1)}s` : `${Math.round(durationMs)}ms`}</strong>
          <span>{outMeta ? `${outMeta.pages} page${outMeta.pages === 1 ? '' : 's'}` : 'Ready'}</span>
        </div>
      </div>

      <div className="dv-compare-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'before'} className={tab === 'before' ? 'active' : ''} onClick={() => setTab('before')}>
          Before
        </button>
        <button type="button" role="tab" aria-selected={tab === 'after'} className={tab === 'after' ? 'active' : ''} onClick={() => setTab('after')}>
          After
        </button>
        <button type="button" role="tab" aria-selected={tab === 'side'} className={tab === 'side' ? 'active' : ''} onClick={() => setTab('side')}>
          Side by side
        </button>
      </div>

      {(isOrigPdf || isOutPdf) && maxPages > 1 && (
        <div className="dv-compare-nav">
          <button type="button" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} aria-label="Previous page">
            <ChevronLeft size={16} />
          </button>
          <span>Page {page} / {maxPages}{canSyncPages ? ' (synced)' : ''}</span>
          <button type="button" disabled={page >= maxPages} onClick={() => setPage((p) => Math.min(maxPages, p + 1))} aria-label="Next page">
            <ChevronRight size={16} />
          </button>
        </div>
      )}

      <div className={`dv-compare-stage ${tab === 'side' ? 'side' : ''}`}>
        {(tab === 'before' || tab === 'side') && (
          <div className="dv-compare-pane">
            <small>{originalFile.name}</small>
            {renderPreviewByName(originalFile.name, originalFile, page, setOrigMeta)}
          </div>
        )}
        {(tab === 'after' || tab === 'side') && (
          <div className="dv-compare-pane">
            <small>{outputResult.name}</small>
            {renderPreviewByName(outputResult.name, outputResult.blob, page, setOutMeta)}
          </div>
        )}
      </div>

      {hasDetails && (
        <details className="dv-view-details" style={{ marginTop: 12, borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface-2)', padding: '10px 12px' }}>
          <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'space-between', listStyle: 'none' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              {validation?.status === 'Manual Review Recommended'
                ? <AlertTriangle size={14} color="#f59e0b" />
                : <CheckCircle2 size={14} color="#32d583" />}
              View Conversion Details
            </span>
            <ChevronDown size={15} />
          </summary>
          <div style={{ marginTop: 10, fontSize: 12, lineHeight: 1.5, opacity: 0.9, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {validation?.status && <div><strong>Status:</strong> {validation.status}</div>}
            {validation?.warnings?.length > 0 && <div><strong>Notes:</strong> {validation.warnings.join(' ')}</div>}
            {fontReport?.records?.map((r, i) => (
              <div key={i}>
                <strong>{r.requestedFamily}{r.requestedStyle !== 'Regular' ? ` ${r.requestedStyle}` : ''}</strong>
                {' → '}
                <strong>{r.resolvedFamily}</strong>
                {r.embeddedBytes > 0 ? ` · ${r.embeddedBytes.toLocaleString()} B embedded` : ''}
                {r.pages?.length ? ` · p. ${r.pages.join(', ')}` : ''}
              </div>
            ))}
            {!fontReport?.records?.length && fontReport?.substitutions?.length > 0 && (
              <div><strong>Font replacements:</strong> {fontReport.substitutions.map((s) => `${s.from} → ${s.to}`).join(', ')}</div>
            )}
          </div>
        </details>
      )}
    </section>
  );
}
