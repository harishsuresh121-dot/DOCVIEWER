import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ChevronLeft, ChevronRight, CornerDownRight, Share2, ZoomIn, ZoomOut } from 'lucide-react';
import { useI18n } from './i18n';
import { normalizeSafeUrl } from './hyperlinks';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.25;

function PdfPage({ doc, number, width, onOpenLink, onLinkMenu, onJumpPage }) {
  const { t } = useI18n();
  const canvasRef = useRef(null);
  const [links, setLinks] = useState([]);
  const [cssSize, setCssSize] = useState({ w: Math.floor(width), h: Math.floor(width * 1.414) });

  useEffect(() => {
    let cancelled = false;
    let task;
    let pageRef = null;
    (async () => {
      try {
        const page = await doc.getPage(number);
        pageRef = page;
        if (cancelled) {
          try { page.cleanup(); } catch { /* noop */ }
          return;
        }
        const base = page.getViewport({ scale: 1 });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const wanted = (width / base.width) * dpr;
        const maxPixels = 12000000;
        const renderScale = Math.min(wanted, Math.sqrt(maxPixels / Math.max(base.width * base.height, 1)));
        const viewport = page.getViewport({ scale: renderScale });
        const cssViewport = page.getViewport({ scale: width / base.width });
        const cssW = Math.floor(width);
        const cssH = Math.floor((width * base.height) / base.width);
        if (!cancelled) setCssSize({ w: cssW, h: cssH });

        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;
        const context = canvas.getContext('2d', { alpha: false });
        task = page.render({ canvasContext: context, viewport });
        await task.promise;

        // Extract genuine PDF link annotations mapped cleanly onto the zoomed/rotated viewport.
        try {
          const anns = await page.getAnnotations({ intent: 'display' });
          if (!cancelled && Array.isArray(anns)) {
            const parsed = [];
            for (const ann of anns) {
              if (ann.subtype !== 'Link' || !Array.isArray(ann.rect)) continue;
              const [x1, y1, x2, y2] = ann.rect;
              const [a, b, c, d, e, f] = cssViewport.transform;
              const p1x = a * x1 + c * y1 + e;
              const p1y = b * x1 + d * y1 + f;
              const p2x = a * x2 + c * y2 + e;
              const p2y = b * x2 + d * y2 + f;
              const left = Math.min(p1x, p2x);
              const top = Math.min(p1y, p2y);
              const w = Math.abs(p2x - p1x);
              const h = Math.abs(p2y - p1y);
              if (w < 2 || h < 2) continue;

              if (ann.url || ann.unsafeUrl) {
                const candidate = ann.url || ann.unsafeUrl;
                const check = normalizeSafeUrl(candidate);
                if (check.ok) {
                  parsed.push({
                    id: ann.id || `${left}-${top}-${parsed.length}`,
                    left, top, width: w, height: h,
                    url: check.url,
                    internal: false,
                    label: ann.title || check.host,
                  });
                }
              } else if (ann.dest) {
                parsed.push({
                  id: ann.id || `${left}-${top}-${parsed.length}`,
                  left, top, width: w, height: h,
                  dest: ann.dest,
                  internal: true,
                  label: 'Internal page link',
                });
              }
            }
            setLinks(parsed);
          }
        } catch {
          /* Link annotation extraction is best-effort. */
        }
      } catch (renderError) {
        if (!cancelled && renderError?.name !== 'RenderingCancelledException') console.error(renderError);
      } finally {
        try { pageRef?.cleanup(); } catch { /* noop */ }
      }
    })();
    return () => {
      cancelled = true;
      try {
        task?.cancel();
      } catch {
        /* already finished */
      }
      if (canvasRef.current) {
        canvasRef.current.width = 0;
        canvasRef.current.height = 0;
      }
    };
  }, [doc, number, width]);

  const handleInternalJump = async (dest) => {
    try {
      const explicit = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
      if (Array.isArray(explicit) && explicit[0]) {
        const idx = await doc.getPageIndex(explicit[0]);
        onJumpPage?.(idx + 1);
      }
    } catch {
      /* Ignore broken destination */
    }
  };

  return (
    <div className="dv-pdf-page-wrap" style={{ width: cssSize.w, height: cssSize.h, position: 'relative' }}>
      <canvas ref={canvasRef} data-page={number} className="dv-pdf-page" aria-label={t('pdf.pageAria', { 0: number })} />
      {links.length > 0 && (
        <div className="dv-pdf-link-layer" aria-label={`Links on page ${number}`}>
          {links.map((lk) => (
            <a
              key={lk.id}
              className="dv-pdf-link"
              href={lk.internal ? '#page' : lk.url}
              target={lk.internal ? undefined : '_blank'}
              rel={lk.internal ? undefined : 'noopener noreferrer'}
              title={lk.internal ? lk.label : lk.url}
              aria-label={lk.internal ? lk.label : `Open link ${lk.url}`}
              style={{ left: lk.left, top: lk.top, width: lk.width, height: lk.height }}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (lk.internal) handleInternalJump(lk.dest);
                else onOpenLink?.(lk.url, lk.label);
              }}
              onContextMenu={(e) => {
                if (lk.internal) return;
                e.preventDefault();
                onLinkMenu?.({ url: lk.url, text: lk.label });
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default function PdfReader({ blob, onShare, initialProgress, onProgress, onOpenLink, onLinkMenu }) {
  const { t } = useI18n();
  const [doc, setDoc] = useState(null);
  const [pages, setPages] = useState(0);
  const [shown, setShown] = useState(6);
  const [baseWidth, setBaseWidth] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const stageRef = useRef(null);
  const pageInputRef = useRef(null);
  const scrollFrame = useRef(0);
  const reportedPageRef = useRef(1);
  const onProgressRef = useRef(onProgress);
  onProgressRef.current = onProgress;
  const initialProgressRef = useRef(initialProgress);
  initialProgressRef.current = initialProgress;
  const restoredRef = useRef(null);
  const [password, setPassword] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [needsPassword, setNeedsPassword] = useState(false);

  useEffect(() => {
    let alive = true;
    let loaded;
    let task;
    setDoc(null);
    setPages(0);
    setShown(6);
    setZoom(1);
    setCurrentPage(1);
    setPageInput('1');
    setError('');
    setLoading(true);
    restoredRef.current = null;
    reportedPageRef.current = 1;
    (async () => {
      try {
        const data = await blob.arrayBuffer();
        if (!alive) return;
        task = pdfjsLib.getDocument({ data, password, isEvalSupported: false, cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/', wasmUrl: '/pdfjs/wasm/' });
        loaded = await task.promise;
        if (!alive) {
          task.destroy();
          return;
        }
        setNeedsPassword(false);
        setDoc(loaded);
        setPages(loaded.numPages);
        const saved = initialProgressRef.current;
        const target = saved?.pages && saved.page > 1 ? Math.min(Math.max(1, Number(saved.page) || 1), loaded.numPages) : 1;
        if (target > 1) {
          setShown(Math.max(6, target));
          setCurrentPage(target);
          setPageInput(String(target));
          restoredRef.current = { target, pages: loaded.numPages };
          reportedPageRef.current = target;
        }
        setLoading(false);
      } catch (loadError) {
        if (!alive) return;
        setNeedsPassword(loadError?.name === 'PasswordException');
        setError(loadError?.message || t('err.pdfOpen'));
        setLoading(false);
      }
    })();
    return () => {
      alive = false;
      restoredRef.current = null;
      try {
        if (typeof loaded?.destroy === 'function') loaded.destroy();
        else task?.destroy();
      } catch {
        /* ignore */
      }
    };
  }, [blob, password]);

  useEffect(() => {
    if (!doc || !restoredRef.current) return;
    const { target } = restoredRef.current;
    restoredRef.current = null;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const canvas = stageRef.current?.querySelector(`canvas.dv-pdf-page[data-page="${target}"]`);
        canvas?.scrollIntoView({ block: 'start' });
      });
    });
  }, [doc, baseWidth]);

  useEffect(() => {
    const element = stageRef.current;
    if (!element) return undefined;
    const update = () => {
      const available = Math.min(element.clientWidth - 20, 760);
      setBaseWidth(Math.max(180, available));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const width = Math.max(140, Math.round(baseWidth * zoom));

  function changeZoom(delta) {
    setZoom((value) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round((value + delta) * 100) / 100)));
  }

  function jumpTo(value) {
    if (!pages) return;
    const target = Math.min(pages, Math.max(1, Math.round(Number(value)) || 1));
    setShown((valueShown) => Math.max(valueShown, target));
    setCurrentPage(target);
    setPageInput(String(target));
    reportedPageRef.current = target;
    onProgressRef.current?.(target, pages);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const canvas = stageRef.current?.querySelector(`canvas.dv-pdf-page[data-page="${target}"]`);
        canvas?.scrollIntoView({ block: 'start' });
      });
    });
  }

  function submitPage(event) {
    event.preventDefault();
    jumpTo(pageInput);
  }

  function handleScroll() {
    if (scrollFrame.current) return;
    scrollFrame.current = requestAnimationFrame(() => {
      scrollFrame.current = 0;
      const stage = stageRef.current;
      if (!stage) return;
      const stageTop = stage.getBoundingClientRect().top;
      const canvases = stage.querySelectorAll('canvas.dv-pdf-page');
      let active = 1;
      for (const canvas of canvases) {
        const rect = canvas.getBoundingClientRect();
        if (rect.top - stageTop <= 90) active = Number(canvas.dataset.page) || active;
        else break;
      }
      // When the stage is scrolled to the very bottom, the last rendered page is the one being read,
      // even if it is too short to reach the top reading line (for example a two-page deck).
      if (canvases.length > 1 && stage.scrollHeight > stage.clientHeight + 4 && stage.scrollTop + stage.clientHeight >= stage.scrollHeight - 3) {
        active = Number(canvases[canvases.length - 1].dataset.page) || active;
      }
      if (active !== reportedPageRef.current) {
        reportedPageRef.current = active;
        onProgressRef.current?.(active, pages);
      }
      setCurrentPage((previous) => (previous === active ? previous : active));
      if (document.activeElement !== pageInputRef.current) setPageInput(String(active));
    });
  }

  return (
    <div className="dv-pdf-reader">
      {doc && (
        <div className="dv-pdf-toolbar" role="toolbar" aria-label={t('viewer.openingPdf')}>
          <div className="dv-pdf-zoom-group">
            <button type="button" aria-label={t('pdf.zoomOut')} disabled={zoom <= MIN_ZOOM} onClick={() => changeZoom(-ZOOM_STEP)}>
              <ZoomOut size={17} />
            </button>
            <button type="button" className="dv-pdf-zoom" aria-label={t('pdf.zoomReset')} onClick={() => setZoom(1)}>
              {Math.round(zoom * 100)}%
            </button>
            <button type="button" aria-label={t('pdf.zoomIn')} disabled={zoom >= MAX_ZOOM} onClick={() => changeZoom(ZOOM_STEP)}>
              <ZoomIn size={17} />
            </button>
          </div>
          <div className="dv-pdf-pager">
            <button type="button" aria-label={t('pdf.prevPage')} disabled={currentPage <= 1} onClick={() => jumpTo(currentPage - 1)}>
              <ChevronLeft size={18} />
            </button>
            <form onSubmit={submitPage} className="dv-pdf-jump">
              <input
                ref={pageInputRef}
                className="dv-pdf-page-input"
                type="number"
                inputMode="numeric"
                min="1"
                max={pages}
                value={pageInput}
                aria-label={t('pdf.pageInputAria')}
                onChange={(event) => setPageInput(event.target.value)}
                onFocus={(event) => event.target.select()}
              />
              <span className="dv-pdf-total">/ {pages}</span>
              <button type="submit" className="dv-pdf-go" aria-label={t('pdf.goToPage')}>
                <CornerDownRight size={15} />
              </button>
            </form>
            <button type="button" aria-label={t('pdf.nextPage')} disabled={currentPage >= pages} onClick={() => jumpTo(currentPage + 1)}>
              <ChevronRight size={18} />
            </button>
          </div>
          {onShare && (
            <button type="button" className="dv-pdf-share" aria-label={t('pdf.share')} onClick={onShare}>
              <Share2 size={17} />
            </button>
          )}
        </div>
      )}
      <div className="dv-pdf-stage" ref={stageRef} onScroll={handleScroll}>
        {loading && (
          <div className="dv-pdf-loading">
            <span className="dv-spinner" />
            <p>{t('viewer.openingPdf')}</p>
          </div>
        )}
        {error && (
          <div className="dv-pdf-loading">
            <p>{error}</p>
            {needsPassword && (
              <form onSubmit={(event) => { event.preventDefault(); setPassword(passwordInput); }}>
                <label className="dv-field">
                  {t('work.currentPassword')}
                  <input type="password" value={passwordInput} onChange={(event) => setPasswordInput(event.target.value)} />
                </label>
                <button className="dv-primary" type="submit">{t('recent.openFile')}</button>
              </form>
            )}
          </div>
        )}
        {doc &&
          width > 0 &&
          Array.from({ length: Math.min(pages, shown) }, (_, index) => (
            <PdfPage
              key={index + 1}
              doc={doc}
              number={index + 1}
              width={width}
              onOpenLink={onOpenLink}
              onLinkMenu={onLinkMenu}
              onJumpPage={jumpTo}
            />
          ))}
        {doc && shown < pages && (
          <button className="dv-load-more" onClick={() => setShown((value) => Math.min(pages, value + 8))}>
            {t('pdf.loadMore', { 0: shown, 1: pages })}
          </button>
        )}
      </div>
      {doc && (
        <div className="dv-pdf-status">
          {pages === 1 ? t('pdf.statusOne', { 0: pages }) : t('pdf.statusMany', { 0: pages })}
        </div>
      )}
    </div>
  );
}
