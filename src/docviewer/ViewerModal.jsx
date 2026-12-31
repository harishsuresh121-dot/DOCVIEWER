import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { X, Star, Download, Trash2, FileWarning, Pencil, Share2, ExternalLink, Copy, AlertTriangle } from 'lucide-react';
import { applyWordLayout } from './wordLayout';
import { sanitizeOoxmlZipBytes } from './xmlSanitize';
import {
  detectPlainTextLinks,
  isMisleadingLink,
  normalizeSafeUrl,
  openExternalLink,
} from './hyperlinks';
import DOMPurify from 'dompurify';
import { FileIcon } from './FileIcon';
import { formatSize, saveBlob, shareFile } from './store';
import { useI18n } from './i18n';
import ZoomSurface from './ZoomSurface';
import SpreadsheetViewer, { buildSheetModel } from './SpreadsheetViewer';
import ZipViewer from './ZipViewer';

const PdfReader = lazy(() => import('./PdfReader'));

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
  const [linkSheet, setLinkSheet] = useState(null);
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
        const rawData = await blob.arrayBuffer();
        assertZip(rawData);
        const data = await sanitizeOoxmlZipBytes(rawData).catch(() => rawData);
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
        // Safely linkify plain-text URLs/emails/phones without altering existing embedded <a> links.
        try {
          const walker = frameDoc.createTreeWalker(frameDoc.body, NodeFilter.SHOW_TEXT);
          const textNodes = [];
          let cur;
          while ((cur = walker.nextNode())) {
            const p = cur.parentElement;
            if (!p || p.closest('a, style, script')) continue;
            if (/(?:https?:\/\/|www\.|mailto:|tel:|sms:|@|\.[a-z]{2,}\b)/i.test(cur.nodeValue || '')) {
              textNodes.push(cur);
            }
          }
          for (const node of textNodes.slice(0, 400)) {
            const parts = detectPlainTextLinks(node.nodeValue || '');
            if (!parts.some((pt) => pt.type === 'link')) continue;
            const frag = frameDoc.createDocumentFragment();
            for (const pt of parts) {
              if (pt.type === 'link') {
                const a = frameDoc.createElement('a');
                a.href = pt.url;
                a.textContent = pt.text;
                a.setAttribute('data-dv-auto', '1');
                a.style.cssText = 'color:#1d4ed8;text-decoration:underline;cursor:pointer;';
                frag.appendChild(a);
              } else {
                frag.appendChild(frameDoc.createTextNode(pt.text));
              }
            }
            node.replaceWith(frag);
          }
        } catch {
          /* Best-effort plain-text link detection */
        }
        // Intercept every embedded & auto-detected hyperlink click inside the Word iframe securely.
        frameDoc.addEventListener('click', (ev) => {
          const a = ev.target?.closest?.('a[href]');
          if (!a) return;
          const href = a.getAttribute('href') || '';
          if (href.startsWith('#')) {
            ev.preventDefault();
            const targetId = href.slice(1);
            const dest = frameDoc.getElementById(targetId) || frameDoc.querySelector(`[name="${targetId}"]`);
            dest?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            return;
          }
          ev.preventDefault();
          handleOpenLink(href, a.textContent || '');
        });
        frameDoc.addEventListener('contextmenu', (ev) => {
          const a = ev.target?.closest?.('a[href]');
          if (!a) return;
          const href = a.getAttribute('href') || '';
          if (href.startsWith('#')) return;
          ev.preventDefault();
          openLinkMenu({ url: href, text: a.textContent || '' });
        });
        const minViewportH = Math.max(480, target.parentElement?.clientHeight || 600);
        const syncFrameSize = () => {
          if (!active || !frame.isConnected) return;
          const firstPage = frameDoc.querySelector('section.docx') || frameDoc.querySelector('.docx');
          let zoomFactor = 1;
          if (firstPage) {
            const available = Math.max(240, target.clientWidth || frame.clientWidth || 360);
            frameDoc.documentElement.style.zoom = '1';
            const natural = firstPage.getBoundingClientRect().width || firstPage.scrollWidth || 816;
            if (natural > available + 1) {
              zoomFactor = available / natural;
              frameDoc.documentElement.style.zoom = String(zoomFactor);
            }
          }
          // Measure rendered height after zoom so every page renders without a cramped 320px box
          // or nested scrollbar, while ZoomSurface handles smooth scrolling & pinch-to-zoom.
          frame.style.height = '1px';
          const pages = [...frameDoc.querySelectorAll('section.docx')];
          let contentH = 0;
          if (pages.length) {
            const maxBottom = pages.reduce((max, el) => Math.max(max, el.getBoundingClientRect().bottom), 0);
            contentH = Math.ceil(maxBottom + 24);
          } else {
            contentH = Math.ceil((frameDoc.body.getBoundingClientRect().height || 0) + 24);
          }
          const finalH = Math.max(minViewportH, contentH);
          frame.style.height = `${finalH}px`;
        };
        syncFrameSize();
        frameDoc.documentElement.style.overflow = 'hidden';
        frameDoc.body.style.overflow = 'hidden';
        // Re-measure once images finish decoding or viewport resizes.
        const onImg = () => syncFrameSize();
        for (const img of frameDoc.querySelectorAll('img')) {
          if (!img.complete) img.addEventListener('load', onImg, { once: true });
        }
        const onWinResize = () => syncFrameSize();
        window.addEventListener('resize', onWinResize);
        const origRemove = frame.remove.bind(frame);
        frame.remove = () => {
          window.removeEventListener('resize', onWinResize);
          origRemove();
        };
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
        const rawData = await blob.arrayBuffer();
        assertZip(rawData);
        const data = await sanitizeOoxmlZipBytes(rawData).catch(() => rawData);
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
          const workbook = XLSX.read(await blob.arrayBuffer(), { cellNF: true, cellText: true, cellDates: true });
          const sheets = workbook.SheetNames.map((name) => ({
            name,
            ...buildSheetModel(workbook.Sheets[name], XLSX),
          }));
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

  function openLinkMenu({ url: rawUrl, text: label = '' }) {
    const check = normalizeSafeUrl(rawUrl);
    if (!check.ok) {
      notify?.(check.reason || 'Blocked unsafe link.');
      return;
    }
    setLinkSheet({
      url: check.url,
      host: check.host,
      app: check.app,
      label: label || check.url,
      misleading: Boolean(check.suspicious) || isMisleadingLink(label, check.url),
      warning: check.suspiciousReason || (isMisleadingLink(label, check.url) ? `Displayed text does not match actual destination (${check.host}).` : ''),
    });
  }

  async function handleOpenLink(rawUrl, displayText = '') {
    const check = normalizeSafeUrl(rawUrl);
    if (!check.ok) {
      notify?.(check.reason || 'Blocked unsafe link.');
      return;
    }
    // Warn before opening suspicious or misleading links!
    if (check.suspicious || isMisleadingLink(displayText, check.url)) {
      openLinkMenu({ url: check.url, text: displayText });
      return;
    }
    const res = await openExternalLink(check.url);
    if (!res.ok) notify?.(res.reason || 'Could not open link.');
  }

  const hasOfficeFrame =
    !error &&
    !loading &&
    ((file.type === 'word' && file.ext !== 'doc' && !text) ||
      (file.type === 'ppt' && file.ext !== 'ppt' && !message));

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
              onOpenLink={handleOpenLink}
              onLinkMenu={openLinkMenu}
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
            <pre className="dv-text-preview">
              {text ? detectPlainTextLinks(text).map((part, idx) => (
                part.type === 'link' ? (
                  <a
                    key={idx}
                    href={part.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="dv-auto-link"
                    onClick={(e) => {
                      e.preventDefault();
                      handleOpenLink(part.url, part.text);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      openLinkMenu({ url: part.url, text: part.text });
                    }}
                  >
                    {part.text}
                  </a>
                ) : part.text
              )) : t('viewer.emptyFile')}
            </pre>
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
            <div
              ref={pptxHostRef}
              className="dv-pptx-preview"
              style={{ display: message || file.ext === 'ppt' ? 'none' : 'block' }}
              onClick={(e) => {
                const a = e.target?.closest?.('a[href]');
                if (!a) return;
                const href = a.getAttribute('href') || '';
                if (!href || href.startsWith('#')) return;
                e.preventDefault();
                handleOpenLink(href, a.textContent || '');
              }}
              onContextMenu={(e) => {
                const a = e.target?.closest?.('a[href]');
                if (!a) return;
                const href = a.getAttribute('href') || '';
                if (!href || href.startsWith('#')) return;
                e.preventDefault();
                openLinkMenu({ url: href, text: a.textContent || '' });
              }}
            />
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

        {!error && html && <iframe title={file.name} className="dv-doc-preview dv-html-full" sandbox="" srcDoc={html} />}

        {!error && sheet && (
          <ZoomSurface docKey={`${file.name}-${file.size}`} maxScale={5}>
            <SpreadsheetViewer
              sheets={sheet.sheets}
              onOpenLink={handleOpenLink}
              onLinkMenu={openLinkMenu}
            />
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

        {!error && file.type === 'zip' && (
          <ZipViewer blob={file.blob} fileName={file.name} notify={notify} />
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
      {linkSheet && (
        <div
          className="dv-sheet-backdrop"
          style={{ zIndex: 260 }}
          onMouseDown={(e) => e.target === e.currentTarget && setLinkSheet(null)}
        >
          <section className="dv-sheet" role="dialog" aria-modal="true" aria-label="Link actions">
            <div className="dv-sheet-grip" />
            <header className="dv-sheet-head">
              <div>
                <h2>{linkSheet.app?.label || 'Open Link'}</h2>
                <p style={{ wordBreak: 'break-all' }}>{linkSheet.host}</p>
              </div>
              <button type="button" aria-label="Close" onClick={() => setLinkSheet(null)}><X size={20} /></button>
            </header>
            {linkSheet.misleading && (
              <div className="dv-compare-warn" role="alert" style={{ marginBottom: 10 }}>
                <AlertTriangle size={16} />
                <div>
                  <strong>Check this destination carefully</strong>
                  <small>{linkSheet.warning}</small>
                </div>
              </div>
            )}
            <p className="dv-sheet-text" style={{ wordBreak: 'break-all', fontSize: 12.5 }}>{linkSheet.url}</p>
            <div className="dv-save-actions" style={{ flexDirection: 'column' }}>
              <button
                type="button"
                className="dv-primary"
                onClick={async () => {
                  const target = linkSheet.url;
                  setLinkSheet(null);
                  const res = await openExternalLink(target);
                  if (!res.ok) notify?.(res.reason || 'Could not open link.');
                }}
              >
                <ExternalLink size={16} /> Open in {linkSheet.app?.label || 'Browser'}
              </button>
              <button
                type="button"
                className="dv-secondary"
                onClick={async () => {
                  try { await navigator.clipboard.writeText(linkSheet.url); notify?.('Link copied.'); }
                  catch { notify?.('Could not copy link.'); }
                  setLinkSheet(null);
                }}
              >
                <Copy size={16} /> Copy Link
              </button>
              <button
                type="button"
                className="dv-secondary"
                onClick={async () => {
                  try {
                    if (navigator.share) await navigator.share({ url: linkSheet.url, title: linkSheet.label });
                    else { await navigator.clipboard.writeText(linkSheet.url); notify?.('Link copied.'); }
                  } catch { /* cancelled */ }
                  setLinkSheet(null);
                }}
              >
                <Share2 size={16} /> Share Link
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
