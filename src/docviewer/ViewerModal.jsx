import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { X, Star, Download, Trash2, FileWarning, Pencil, Share2 } from 'lucide-react';
import { applyWordLayout } from './wordLayout';
import DOMPurify from 'dompurify';
import { FileIcon } from './FileIcon';
import { formatSize, saveBlob, shareFile } from './store';
import { useI18n } from './i18n';
import ZoomSurface from './ZoomSurface';

const PdfReader = lazy(() => import('./PdfReader'));
const SHEET_ROW_LIMIT = 300;

export default function ViewerModal({ file, onClose, onStar, onTrash, onRename, onProgress, notify, readingProgress = true }) {
  const { t } = useI18n();
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [html, setHtml] = useState('');
  const [note, setNote] = useState('');
  const [sheet, setSheet] = useState(null);
  const [message, setMessage] = useState(null);
  const [slideCount, setSlideCount] = useState(0);
  const [docFormatted, setDocFormatted] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const docxHostRef = useRef(null);
  const docHostRef = useRef(null);
  const pptxHostRef = useRef(null);

  useEffect(() => {
    let active = true;
    let objectUrl = '';
    let pptxPreview = null;
    let hostFrame = null;

    setText('');
    setHtml('');
    setNote('');
    setSheet(null);
    setMessage(null);
    setSlideCount(0);
    setDocFormatted(false);
    setError('');
    setLoading(true);

    const host = docxHostRef.current;
    if (host) host.replaceChildren();
    const docHost = docHostRef.current;
    if (docHost) docHost.replaceChildren();
    const pptHost = pptxHostRef.current;
    if (pptHost) pptHost.replaceChildren();

    function assertZip(data) {
      const head = new Uint8Array(data, 0, Math.min(4, data.byteLength));
      if (head.length < 4 || head[0] !== 0x50 || head[1] !== 0x4b) throw new Error(t('viewer.legacyError'));
    }

    async function renderDocx(blob, ext) {
      if (ext === 'doc') {
        try {
          const { renderLegacyDocHtml, mountLegacyDoc } = await import('./msdoc');
          const rendered = await renderLegacyDocHtml(blob);
          if (!active) return;
          const target = docHostRef.current;
          if (!target) throw new Error(t('err.open'));
          mountLegacyDoc(target, rendered);
          if (active) setDocFormatted(true);
          return;
        } catch {
          /* Fall back to extracted text for older or unusual .doc variants. */
        }
        const { extractLegacyDoc } = await import('./legacyOffice');
        const extracted = await extractLegacyDoc(blob);
        if (!extracted.trim()) throw new Error(t('viewer.legacyError'));
        if (active) {
          setText(extracted);
          setNote(t('viewer.docLegacyNote'));
        }
        return;
      }
      const target = docxHostRef.current;
      if (!target) throw new Error(t('err.open'));
      try {
        const frame = document.createElement('iframe');
        frame.className = 'dv-office-frame';
        frame.title = file.name;
        frame.setAttribute('sandbox', 'allow-same-origin');
        target.replaceChildren(frame);
        hostFrame = frame;
        const frameDoc = frame.contentDocument;
        frameDoc.open();
        frameDoc.write('<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#e8e9ec;}body{padding:0;}</style></head><body></body></html>');
        frameDoc.close();
        const data = await blob.arrayBuffer();
        assertZip(data);
        const { renderAsync } = await import('docx-preview');
        await renderAsync(data, frameDoc.body, frameDoc.body, {
          className: 'docx',
          inWrapper: false,
          ignoreLastRenderedPageBreak: false,
          renderHeaders: true,
          renderFooters: true,
          renderFootnotes: true,
          useBase64URL: true,
          renderAltChunks: false,
        });
        if (!active) return;
        if (frameDoc.fonts?.ready) {
          try {
            await frameDoc.fonts.ready;
          } catch {
            /* Font readiness is optional. */
          }
        }
        if (!active) return;
        await applyWordLayout(frameDoc.body, data);
        const firstPage = frameDoc.querySelector('section.docx') || frameDoc.querySelector('.docx');
        if (firstPage) {
          const available = Math.max(240, frame.clientWidth || target.clientWidth || 360);
          const natural = firstPage.getBoundingClientRect().width || firstPage.scrollWidth || 816;
          if (natural > available + 1) {
            frameDoc.documentElement.style.zoom = String(available / natural);
          }
        }
      } catch (styledError) {
        target.replaceChildren();
        hostFrame = null;
        try {
          const { extractDocxText } = await import('./docx');
          const extracted = await extractDocxText(blob);
          if (active) {
            setText(extracted);
            setNote(t('viewer.docxTextOnly'));
          }
        } catch {
          throw styledError;
        }
      }
    }

    async function renderPptx(blob, ext) {
      if (ext === 'ppt') {
        const { extractLegacyPpt } = await import('./legacyOffice');
        const extracted = await extractLegacyPpt(blob);
        if (!extracted.text.trim()) throw new Error(t('viewer.legacyError'));
        if (active) {
          setText(extracted.text);
          setSlideCount(extracted.slides.length);
          setNote(t('viewer.pptLegacyNote'));
        }
        return;
      }
      const target = pptxHostRef.current;
      if (!target) throw new Error(t('viewer.pptxError'));
      try {
        const data = await blob.arrayBuffer();
        assertZip(data);
        const { init } = await import('pptx-preview');
        const style = getComputedStyle(target);
        const padding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
        const available = (target.clientWidth || 360) - padding - 1;
        const width = Math.max(240, Math.min(Math.floor(available), 760));
        const preview = init(target, { width, height: Math.round((width * 9) / 16), mode: 'list' });
        pptxPreview = preview;
        const deck = await preview.preview(data);
        if (!active) return;
        const total = deck?.slides?.length || target.querySelectorAll('.pptx-preview-slide-wrapper').length;
        setSlideCount(total);
      } catch (renderError) {
        if (pptxPreview) {
          try {
            pptxPreview.destroy();
          } catch {
            /* ignore */
          }
          pptxPreview = null;
        }
        target.replaceChildren();
        if (active) setMessage({ title: t('viewer.pptTitle'), body: t('viewer.pptxError') });
      }
    }

    async function load() {
      try {
        const blob = file.blob;
        if (!blob) throw new Error(t('err.fileGone'));
        if (file.type === 'pdf' || file.type === 'image') {
          objectUrl = URL.createObjectURL(blob);
          if (active) {
            setUrl(objectUrl);
            setLoading(false);
          }
        } else if (file.type === 'txt') {
          const raw = await blob.text();
          if (active) {
            if (file.ext === 'html' || file.ext === 'htm') setHtml(DOMPurify.sanitize(raw));
            else setText(raw);
          }
        } else if (file.type === 'word') {
          await renderDocx(blob, file.ext);
        } else if (file.type === 'excel') {
          const XLSX = await import('xlsx');
          const workbook = XLSX.read(await blob.arrayBuffer());
          const sheets = workbook.SheetNames.map((name) => {
            const all = XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, blankrows: false });
            return { name, total: all.length, rows: all.slice(0, SHEET_ROW_LIMIT) };
          });
          if (active) setSheet({ sheets, active: 0 });
        } else if (file.type === 'ppt') {
          await renderPptx(blob, file.ext);
        }
        if (active) setLoading(false);
      } catch (loadError) {
        if (active) {
          if (file.type === 'word' && file.ext === 'doc') {
            setMessage({ title: t('viewer.cantPreview'), body: loadError.message || t('viewer.legacyError') });
          } else if (file.type === 'word') {
            setError(loadError.message || t('err.open'));
          } else if (file.type === 'ppt' && file.ext === 'ppt') {
            setMessage({ title: t('viewer.pptTitle'), body: loadError.message || t('viewer.legacyError') });
          } else if (file.type === 'ppt') {
            setMessage({ title: t('viewer.pptTitle'), body: t('viewer.pptxError') });
          } else {
            setError(loadError.message || t('err.open'));
          }
          setLoading(false);
        }
      }
    }
    load();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      if (pptxPreview) {
        try {
          pptxPreview.destroy();
        } catch {
          /* ignore */
        }
      }
      hostFrame?.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  async function download() {
    if (!file.blob) {
      notify?.(t('err.originalGone'));
      return;
    }
    try {
      const outcome = await saveBlob(file.blob, file.name);
      if (outcome === 'shared') notify?.(t('err.shared'));
    } catch (downloadError) {
      if (!/cancel/i.test(downloadError?.message || '')) notify?.(t('err.export'));
    }
  }

  async function shareDocument() {
    if (!file.blob) {
      notify?.(t('err.originalGone'));
      return;
    }
    try {
      const outcome = await shareFile(file.blob, file.name);
      if (outcome === 'downloaded') notify?.(t('toast.downloaded'));
      else if (outcome === 'shared') notify?.(t('err.shared'));
    } catch (shareError) {
      if (!/cancel/i.test(shareError?.message || '')) notify?.(t('toast.shareFailed'));
    }
  }

  const hasOfficeFrame =
    !error &&
    !loading &&
    ((file.type === 'word' && file.ext !== 'doc' && !text) ||
      (file.type === 'ppt' && file.ext !== 'ppt' && !message));
  const activeSheet = sheet?.sheets?.[sheet.active];

  return (
    <div className="dv-viewer" role="dialog" aria-modal="true" aria-label={t('viewer.aria', { 0: file.name })}>
      <header className="dv-viewer-header">
        <FileIcon type={file.type} size={32} />
        <div className="dv-viewer-title">
          <strong>{file.name}</strong>
          <small>{formatSize(file.size)}</small>
        </div>
        <button type="button" className="dv-viewer-close" aria-label={t('viewer.close')} onClick={onClose}>
          <X size={21} />
        </button>
      </header>
      <div className="dv-viewer-actions" role="toolbar" aria-label="Document actions">
        <button type="button" aria-label={t('work.rename')} onClick={() => onRename(file)}>
          <Pencil size={18} /><span>{t('work.rename')}</span>
        </button>
        <button type="button" aria-label={t('viewer.favorite')} onClick={() => onStar(file)} className={file.starred ? 'is-starred' : ''}>
          <Star size={18} fill={file.starred ? '#ffc247' : 'none'} /><span>{t('viewer.favorite')}</span>
        </button>
        <button type="button" aria-label={t('viewer.share')} onClick={shareDocument}>
          <Share2 size={18} /><span>{t('viewer.share')}</span>
        </button>
        <button type="button" aria-label={t('viewer.download')} onClick={download}>
          <Download size={18} /><span>{t('viewer.download')}</span>
        </button>
        <button type="button" className="dv-viewer-trash" aria-label={t('viewer.trash')} onClick={() => onTrash(file)}>
          <Trash2 size={18} /><span>Delete</span>
        </button>
      </div>

      <div className={`dv-viewer-body type-${file.type} ${hasOfficeFrame ? 'has-office' : ''}`}>
        {error && (
          <div className="dv-viewer-message">
            <FileWarning size={40} strokeWidth={1.4} />
            <h3>{t('viewer.cantPreview')}</h3>
            <p>{error}</p>
            <button onClick={download}>{t('viewer.downloadOriginal')}</button>
          </div>
        )}

        {!error && file.type === 'pdf' && file.blob && (
          <Suspense
            fallback={
              <div className="dv-pdf-loading">
                <span className="dv-spinner" />
                <p>{t('viewer.openingPdf')}</p>
              </div>
            }
          >
            <PdfReader
              blob={file.blob}
              initialProgress={readingProgress ? file.progress : null}
              onProgress={(page, pages) => onProgress?.(file.id, page, pages)}
            />
          </Suspense>
        )}

        {!error && file.type === 'image' && url && (
          <ZoomSurface docKey={`${file.name}-${file.size}`} maxScale={8}>
            <div className="dv-image-stage">
              <img src={url} alt={file.name} />
            </div>
          </ZoomSurface>
        )}

        {!error && file.type === 'txt' && !html && !loading && (
          <ZoomSurface docKey={`${file.name}-${file.size}`} maxScale={5}>
            <pre className="dv-text-preview">{text || t('viewer.emptyFile')}</pre>
          </ZoomSurface>
        )}

        {!error && file.type === 'word' && (
          <ZoomSurface docKey={`${file.name}-${file.size}`} maxScale={5}>
            <div ref={docxHostRef} className="dv-docx-host" style={{ display: text || file.ext === 'doc' ? 'none' : 'flex' }} />
            <div ref={docHostRef} className="dv-doc-msdoc" style={{ display: file.ext === 'doc' && !text && docFormatted ? 'block' : 'none' }} />
            {!loading && text && (
              <>
                {note && <p className="dv-legacy-note">{note}</p>}
                <pre className="dv-text-preview">{text || t('viewer.emptyFile')}</pre>
              </>
            )}
          </ZoomSurface>
        )}

        {!error && file.type === 'ppt' && (
          <ZoomSurface docKey={`${file.name}-${file.size}`} maxScale={5}>
            <div ref={pptxHostRef} className="dv-pptx-preview" style={{ display: message || file.ext === 'ppt' ? 'none' : 'block' }} />
            {!loading && slideCount > 0 && <p className="dv-slide-count">{t('viewer.slideCount', { 0: slideCount })}</p>}
            {!loading && file.ext === 'ppt' && text && (
              <>
                {note && <p className="dv-legacy-note">{note}</p>}
                <pre className="dv-text-preview">{text}</pre>
              </>
            )}
          </ZoomSurface>
        )}

        {!error && loading && file.type !== 'pdf' && (
          <div className="dv-pdf-loading">
            <span className="dv-spinner" />
            <p>{t('viewer.openingFile')}</p>
          </div>
        )}

        {!error && html && <iframe title={file.name} className="dv-doc-preview" sandbox="" srcDoc={html} />}

        {!error && sheet && activeSheet && (
          <ZoomSurface docKey={`${file.name}-${file.size}`} maxScale={5}>
          <div className="dv-sheet-preview">
            {sheet.sheets.length > 1 && (
              <div className="dv-sheet-tabs" role="tablist" aria-label={t('viewer.sheetsAria')}>
                {sheet.sheets.map((item, index) => (
                  <button
                    key={item.name + index}
                    type="button"
                    role="tab"
                    aria-selected={index === sheet.active}
                    className={index === sheet.active ? 'selected' : ''}
                    onClick={() => setSheet((previous) => ({ ...previous, active: index }))}
                  >
                    {item.name}
                  </button>
                ))}
              </div>
            )}
            <p className="dv-sheet-name">{activeSheet.name}</p>
            <table>
              <tbody>
                {activeSheet.rows.map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {row.map((cell, cellIndex) => (
                      <td key={cellIndex}>{cell ?? ''}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {activeSheet.total > activeSheet.rows.length && (
              <p className="dv-sheet-limit">{t('viewer.rowLimit', { 0: activeSheet.rows.length, 1: activeSheet.total })}</p>
            )}
          </div>
          </ZoomSurface>
        )}

        {!error && message && (
          <div className="dv-viewer-message">
            <FileIcon type={file.type} size={56} />
            <h3>{message.title}</h3>
            <p>{message.body}</p>
            <button onClick={download}>{t('viewer.downloadOriginal')}</button>
          </div>
        )}

        {!error && file.type === 'other' && (
          <div className="dv-viewer-message">
            <FileWarning size={40} strokeWidth={1.4} />
            <h3>{t('viewer.otherTitle')}</h3>
            <p>{t('viewer.otherBody')}</p>
            <button onClick={download}>{t('viewer.downloadOriginal')}</button>
          </div>
        )}
      </div>
    </div>
  );
}
