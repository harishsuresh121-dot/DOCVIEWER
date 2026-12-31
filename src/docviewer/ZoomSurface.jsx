import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Minus, Plus, Maximize2, RotateCcw } from 'lucide-react';
import { getDocZoom, getPrefs, saveDocZoom } from './prefs';

const PRESETS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 5];

/**
 * Universal native-feel pinch-to-zoom container for PDF, Word, Excel, PowerPoint,
 * TXT, images, and comparison previews.
 * - Two-finger pinch around midpoint (Pointer Events + rAF GPU transform)
 * - One-finger pan when zoomed in (diagonal, boundary-clamped)
 * - Double-tap zoom (200% at tap point ↔ fit)
 * - Desktop Ctrl/Cmd + wheel, Ctrl/Cmd + +/-/0
 * - Floating auto-hiding toolbar ([ − ]  150%  [ + ]  [ Fit ])
 */
export default function ZoomSurface({
  children,
  docKey = '',
  minScale = 0.25,
  maxScale = 5,
  className = '',
  controlledScale = null,
  onScaleChange = null,
  disabled = false,
}) {
  const prefs = getPrefs();
  const pinchEnabled = prefs.pinchZoom !== false;
  const doubleTapEnabled = prefs.doubleTapZoom !== false;
  const showControlsPref = prefs.showZoomControls !== false;

  const containerRef = useRef(null);
  const contentRef = useRef(null);
  const pointersRef = useRef(new Map());
  const stateRef = useRef({
    scale: controlledScale ?? getDocZoom(docKey) ?? 1,
    x: 0,
    y: 0,
    lastTap: 0,
    lastTapX: 0,
    lastTapY: 0,
    startDist: 0,
    startScale: 1,
    startMidX: 0,
    startMidY: 0,
    startX: 0,
    startY: 0,
    panStartX: 0,
    panStartY: 0,
    panOriginX: 0,
    panOriginY: 0,
    rafId: 0,
  });

  const [displayScale, setDisplayScale] = useState(stateRef.current.scale);
  const [hudVisible, setHudVisible] = useState(false);
  const [presetOpen, setPresetOpen] = useState(false);
  const hudTimerRef = useRef(null);

  const clampScale = useCallback((v) => Math.max(minScale, Math.min(maxScale, v)), [minScale, maxScale]);

  const clampPan = useCallback((x, y, scale) => {
    const el = containerRef.current;
    if (!el || scale <= 1.01) return { x: 0, y: 0 };
    const maxX = Math.max(0, (el.clientWidth * (scale - 1)) / 2);
    const maxY = Math.max(0, (el.clientHeight * (scale - 1)) / 2);
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    };
  }, []);

  const applyTransform = useCallback((commit = false) => {
    const st = stateRef.current;
    if (st.rafId) cancelAnimationFrame(st.rafId);
    st.rafId = requestAnimationFrame(() => {
      st.rafId = 0;
      const node = contentRef.current;
      if (node) {
        node.style.transform = `translate3d(${st.x.toFixed(1)}px, ${st.y.toFixed(1)}px, 0) scale(${st.scale.toFixed(4)})`;
      }
      if (commit) {
        setDisplayScale(st.scale);
        saveDocZoom(docKey, st.scale);
        onScaleChange?.(st.scale);
      }
    });
  }, [docKey, onScaleChange]);

  const showControls = useCallback(() => {
    /* Zoom bar stays persistently visible at the bottom when enabled in Settings. */
  }, []);

  const flashHud = useCallback(() => {
    setHudVisible(true);
    clearTimeout(hudTimerRef.current);
    hudTimerRef.current = setTimeout(() => setHudVisible(false), 900);
  }, []);

  const setZoom = useCallback((nextScale, focalClientX = null, focalClientY = null) => {
    const st = stateRef.current;
    const target = clampScale(nextScale);
    let nx = st.x;
    let ny = st.y;
    if (focalClientX != null && focalClientY != null && containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      const fx = focalClientX - (rect.left + rect.width / 2);
      const fy = focalClientY - (rect.top + rect.height / 2);
      const ratio = target / Math.max(0.01, st.scale);
      nx = fx - (fx - st.x) * ratio;
      ny = fy - (fy - st.y) * ratio;
    }
    const clamped = clampPan(nx, ny, target);
    st.scale = target;
    st.x = clamped.x;
    st.y = clamped.y;
    applyTransform(true);
    flashHud();
    showControls();
  }, [applyTransform, clampPan, clampScale, flashHud, showControls]);

  const resetZoom = useCallback(() => {
    const st = stateRef.current;
    st.scale = 1;
    st.x = 0;
    st.y = 0;
    applyTransform(true);
    flashHud();
    showControls();
  }, [applyTransform, flashHud, showControls]);

  // Sync controlled scale for side-by-side comparison zoom
  useEffect(() => {
    if (controlledScale == null) return;
    if (Math.abs(controlledScale - stateRef.current.scale) > 0.01) {
      const st = stateRef.current;
      st.scale = clampScale(controlledScale);
      const c = clampPan(st.x, st.y, st.scale);
      st.x = c.x;
      st.y = c.y;
      applyTransform(false);
      setDisplayScale(st.scale);
    }
  }, [controlledScale, applyTransform, clampPan, clampScale]);

  // Initial load of remembered zoom
  useEffect(() => {
    applyTransform(false);
    return () => {
      clearTimeout(hudTimerRef.current);
      if (stateRef.current.rafId) cancelAnimationFrame(stateRef.current.rafId);
    };
  }, [applyTransform]);

  // Desktop Ctrl/Cmd + wheel zoom & keyboard shortcuts
  useEffect(() => {
    if (disabled) return undefined;
    const el = containerRef.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
        setZoom(stateRef.current.scale * factor, e.clientX, e.clientY);
      }
    };
    const onKeyDown = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key === '=' || e.key === '+') {
        e.preventDefault();
        setZoom(stateRef.current.scale + 0.25);
      } else if (e.key === '-') {
        e.preventDefault();
        setZoom(stateRef.current.scale - 0.25);
      } else if (e.key === '0') {
        e.preventDefault();
        resetZoom();
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKeyDown);
    return () => {
      el.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [disabled, setZoom, resetZoom]);

  const onPointerDown = (e) => {
    if (disabled) return;
    if (e.target.closest?.('.dv-zoom-bar') || e.target.closest?.('.dv-zoom-presets')) return;
    showControls();
    const map = pointersRef.current;
    map.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const st = stateRef.current;

    if (map.size === 2 && pinchEnabled) {
      const [a, b] = [...map.values()];
      st.startDist = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      st.startScale = st.scale;
      st.startMidX = (a.x + b.x) / 2;
      st.startMidY = (a.y + b.y) / 2;
      st.startX = st.x;
      st.startY = st.y;
      try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
    } else if (map.size === 1) {
      st.panStartX = e.clientX;
      st.panStartY = e.clientY;
      st.panOriginX = st.x;
      st.panOriginY = st.y;
      // Double-tap detection
      if (doubleTapEnabled && e.pointerType === 'touch') {
        const now = Date.now();
        const dt = now - st.lastTap;
        const dd = Math.hypot(e.clientX - st.lastTapX, e.clientY - st.lastTapY);
        if (dt > 40 && dt < 280 && dd < 28) {
          st.lastTap = 0;
          if (st.scale > 1.2) resetZoom();
          else setZoom(2, e.clientX, e.clientY);
          return;
        }
        st.lastTap = now;
        st.lastTapX = e.clientX;
        st.lastTapY = e.clientY;
      }
    }
  };

  const onPointerMove = (e) => {
    if (disabled) return;
    const map = pointersRef.current;
    if (!map.has(e.pointerId)) return;
    map.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const st = stateRef.current;

    if (map.size >= 2 && pinchEnabled) {
      const [a, b] = [...map.values()];
      const dist = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      const nextScale = clampScale(st.startScale * (dist / st.startDist));
      const panDx = midX - st.startMidX;
      const panDy = midY - st.startMidY;
      const c = clampPan(st.startX + panDx, st.startY + panDy, nextScale);
      st.scale = nextScale;
      st.x = c.x;
      st.y = c.y;
      applyTransform(false);
      setDisplayScale(nextScale);
      flashHud();
    } else if (map.size === 1 && st.scale > 1.02) {
      const dx = e.clientX - st.panStartX;
      const dy = e.clientY - st.panStartY;
      const c = clampPan(st.panOriginX + dx, st.panOriginY + dy, st.scale);
      st.x = c.x;
      st.y = c.y;
      applyTransform(false);
    }
  };

  const onPointerUpOrCancel = (e) => {
    const map = pointersRef.current;
    map.delete(e.pointerId);
    if (map.size < 2) {
      applyTransform(true);
    }
  };

  const pct = Math.round(displayScale * 100);
  const reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  return (
    <div
      className={`dv-zoom-shell ${className}`}
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        minHeight: 0,
        minWidth: 0,
        flex: 1,
        position: 'relative',
      }}
    >
      <div
        ref={containerRef}
        className="dv-zoom-surface"
        style={{
          position: 'relative',
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          overflow: displayScale > 1.02 ? 'hidden' : 'auto',
          touchAction: displayScale > 1.02 ? 'none' : 'pan-x pan-y',
          width: '100%',
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUpOrCancel}
        onPointerCancel={onPointerUpOrCancel}
        onDoubleClick={(e) => {
          if (!doubleTapEnabled || disabled || e.target.closest?.('.dv-zoom-bar')) return;
          if (stateRef.current.scale > 1.2) resetZoom();
          else setZoom(2, e.clientX, e.clientY);
        }}
      >
        <div
          ref={contentRef}
          className="dv-zoom-content"
          style={{
            display: 'flex',
            flexDirection: 'column',
            minHeight: '100%',
            width: '100%',
            transformOrigin: 'top center',
            willChange: 'transform',
            transition: reducedMotion ? 'none' : 'transform 180ms cubic-bezier(.22,.61,.36,1)',
          }}
        >
          {children}
        </div>
      </div>

      {hudVisible && (
        <div
          className="dv-zoom-hud"
          aria-live="polite"
          style={{
            position: 'fixed',
            top: '50%',
            left: '50%',
            transform: 'translate(-50%, -50%)',
            padding: '8px 16px',
            borderRadius: 999,
            background: 'rgba(13,14,17,0.86)',
            color: '#fff',
            fontWeight: 600,
            fontSize: 15,
            pointerEvents: 'none',
            zIndex: 60,
          }}
        >
          {pct}%
        </div>
      )}

      {presetOpen && showControlsPref && !disabled && (
        <div
          className="dv-zoom-presets"
          style={{
            position: 'absolute',
            left: '50%',
            bottom: 'calc(64px + env(safe-area-inset-bottom, 0px))',
            transform: 'translateX(-50%)',
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'center',
            gap: 6,
            padding: 8,
            borderRadius: 14,
            background: '#1B1C21',
            border: '1px solid #2B2D34',
            boxShadow: '0 10px 28px rgba(0,0,0,0.45)',
            zIndex: 46,
            maxWidth: '94vw',
            width: 'max-content',
          }}
        >
          {PRESETS.filter((p) => p >= minScale && p <= maxScale).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => { setZoom(p); setPresetOpen(false); }}
              style={{
                minHeight: 40,
                padding: '6px 12px',
                borderRadius: 10,
                border: 'none',
                background: Math.abs(displayScale - p) < 0.03 ? '#FF6500' : '#23252B',
                color: '#F8F9FB',
                fontSize: 13,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {Math.round(p * 100)}%
            </button>
          ))}
        </div>
      )}

      {showControlsPref && !disabled && (
        <div
          className="dv-zoom-dock"
          style={{
            flexShrink: 0,
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            padding: '8px 12px calc(8px + env(safe-area-inset-bottom, 0px))',
            background: 'var(--bg, #141519)',
            borderTop: '1px solid var(--line, #2B2D34)',
            zIndex: 45,
          }}
        >
          <div
            className="dv-zoom-bar"
            role="toolbar"
            aria-label="Zoom controls"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              padding: '2px 6px',
              borderRadius: 999,
              background: '#1B1C21',
              border: '1px solid #2B2D34',
              color: '#F8F9FB',
            }}
          >
            <button type="button" aria-label="Zoom out" onClick={() => setZoom(stateRef.current.scale - 0.25)} style={btnStyle}>
              <Minus size={18} />
            </button>
            <button
              type="button"
              aria-label="Select zoom percentage"
              onClick={() => setPresetOpen((v) => !v)}
              style={{ ...btnStyle, width: 'auto', minWidth: 64, padding: '0 10px', fontSize: 13, fontWeight: 700, color: displayScale !== 1 ? '#FF6500' : '#F8F9FB' }}
            >
              {pct}%
            </button>
            <button type="button" aria-label="Zoom in" onClick={() => setZoom(stateRef.current.scale + 0.25)} style={btnStyle}>
              <Plus size={18} />
            </button>
            <button type="button" aria-label="Fit to screen" onClick={resetZoom} style={{ ...btnStyle, width: 'auto', padding: '0 12px', fontSize: 13, fontWeight: 600, gap: 5 }}>
              {displayScale !== 1 ? <RotateCcw size={15} /> : <Maximize2 size={15} />} Fit
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const btnStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  minWidth: 44,
  minHeight: 44,
  borderRadius: 999,
  border: 'none',
  background: 'transparent',
  color: '#F8F9FB',
  cursor: 'pointer',
};
