import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, AlertTriangle } from 'lucide-react';
import { formatSize } from './store';
import { openPdf, renderPage } from './pdfRender';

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
        frame.style.cssText = 'width:100%;height:380px;border:0;border-radius:6px;background:#fff;display:block';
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
    return () => {
      alive = false;
    };
  }, [blob]);

  if (error) return <p className="dv-compare-note">{error}</p>;
  return <div ref={hostRef} className="dv-compare-docx" />;
}

export default function ConversionPreview({ originalFile, outputResult, durationMs, fontReport }) {
  const [tab, setTab] = useState('after');
  const [page, setPage] = useState(1);
  const [origMeta, setOrigMeta] = useState(null);
  const [outMeta, setOutMeta] = useState(null);

  if (!originalFile || !outputResult?.blob) return null;

  const isOrigPdf = /\.pdf$/i.test(originalFile.name) || originalFile.type === 'application/pdf';
  const isOrigImg = /^image\//.test(originalFile.type) || /\.(png|jpe?g|webp|bmp)$/i.test(originalFile.name);
  const isOutPdf = /\.pdf$/i.test(outputResult.name) || outputResult.blob.type === 'application/pdf';
  const isOutDocx = /\.docx$/i.test(outputResult.name) || outputResult.blob.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const isOutImg = /^image\//.test(outputResult.blob.type) || /\.(png|jpe?g|webp)$/i.test(outputResult.name);

  const canSyncPages = isOrigPdf && isOutPdf;
  const maxPages = Math.max(origMeta?.pages || 1, outMeta?.pages || 1);
  const sizeDiff = outputResult.blob.size - originalFile.size;
  const pct = originalFile.size > 0 ? Math.round((Math.abs(sizeDiff) / originalFile.size) * 100) : 0;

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
          <span>{sizeDiff === 0 ? 'Same size' : sizeDiff < 0 ? `${pct}% smaller` : `${pct}% larger`}</span>
        </div>
      </div>

      {fontReport?.records?.length > 0 && (
        <div className="dv-compare-warn" role="note" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <AlertTriangle size={15} />
            <strong>
              {fontReport.totalFamiliesDetected || fontReport.fonts?.length || 1} famil{(fontReport.totalFamiliesDetected || 1) === 1 ? 'y' : 'ies'} · {fontReport.totalVariantsDetected || fontReport.records.length} variant{(fontReport.totalVariantsDetected || fontReport.records.length) === 1 ? '' : 's'} · {fontReport.embeddedCount} embedded · {fontReport.exactMatches} original · {fontReport.substitutedCount} substituted
              {fontReport.engineVersion ? ` (${fontReport.engineVersion})` : ''}
            </strong>
          </div>
          {fontReport.records.map((r, i) => (
            <small key={i} style={{ opacity: 0.9, display: 'block', lineHeight: 1.45 }}>
              <strong>{r.requestedFamily} {r.requestedStyle !== 'Regular' ? r.requestedStyle : ''}</strong>
              {' → '}
              <strong>{r.resolvedFamily}</strong>
              {r.embeddedBytes > 0
                ? ` · Embedded subset: ${r.embeddedBytes.toLocaleString()} B`
                : ' · Embedded: 0 B'}
              {r.compressedStreamBytes > 0 ? ` (compressed stream: ${r.compressedStreamBytes.toLocaleString()} B)` : ''}
              {r.originalFileBytes > 0 ? ` · Original TTF: ${r.originalFileBytes.toLocaleString()} B` : ''}
              {r.subsetted ? ' · subsetted' : ''}
              {r.pages?.length ? ` · p. ${r.pages.join(', ')}` : ''}
              {r.restricted ? ' · embedding restricted' : ''}
            </small>
          ))}
        </div>
      )}
      {!fontReport?.records?.length && fontReport?.missing?.length > 0 && (
        <div className="dv-compare-warn" role="note">
          <AlertTriangle size={15} />
          <span>
            Missing fonts substituted: {fontReport.substitutions.map((s) => `${s.from} → ${s.to}`).join(', ')}
          </span>
        </div>
      )}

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
            {isOrigPdf ? <PdfPageCanvas blob={originalFile} pageNumber={page} onMeta={setOrigMeta} /> : isOrigImg ? <ImagePreview blob={originalFile} /> : <p className="dv-compare-note">Original document ({originalFile.name.split('.').pop()?.toUpperCase()})</p>}
          </div>
        )}
        {(tab === 'after' || tab === 'side') && (
          <div className="dv-compare-pane">
            <small>{outputResult.name}</small>
            {isOutPdf ? <PdfPageCanvas blob={outputResult.blob} pageNumber={page} onMeta={setOutMeta} /> : isOutDocx ? <DocxPreview blob={outputResult.blob} /> : isOutImg ? <ImagePreview blob={outputResult.blob} /> : <p className="dv-compare-note">Converted file ready ({outputResult.name})</p>}
          </div>
        )}
      </div>
    </section>
  );
}
