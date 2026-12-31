import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument, degrees } from 'pdf-lib';
import { pdfBlob, parseRanges } from './pdfOperations';
import { normalizeFontName, isGenericFont } from './fontEngine';
import {
  classifyPdfPage,
  extractTokens,
  detectHeadersFooters,
  analyzePdfPage,
  buildStructuredDocxChildren,
  buildPositionedLayoutDocxChildren,
  validateGeneratedDocx,
} from './pdfToDocx';
import { ctmToTopDownBox, multiplyMatrix } from './layoutModel.js';
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
export async function openPdf(file, password = '') {
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), password, isEvalSupported: false, cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/', wasmUrl: '/pdfjs/wasm/' });
  const doc = await task.promise;
  if (typeof doc.destroy !== 'function') doc.destroy = () => task.destroy();
  return doc;
}
export async function renderPage(doc, number, scale = 1.5) {
  const page = await doc.getPage(number);
  const base = page.getViewport({ scale: 1 });
  const safeScale = Math.min(scale, Math.sqrt(10000000 / (base.width * base.height)));
  const viewport = page.getViewport({ scale: safeScale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
  await page.render({ canvasContext: canvas.getContext('2d'), viewport, background: '#ffffff' }).promise;
  page.cleanup();
  return { canvas, width: base.width, height: base.height };
}
export const canvasBlob = (canvas, type = 'image/png', quality) => new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('Image export failed.')), type, quality));
export async function pdfImages(file, progress = () => {}, format = 'png', options = {}) {
  const fmt = format === 'jpg' ? 'jpg' : format === 'webp' ? 'webp' : 'png';
  const mime = fmt === 'jpg' ? 'image/jpeg' : fmt === 'webp' ? 'image/webp' : 'image/png';
  const dpi = Math.max(72, Math.min(600, Number(options.dpi) || 150));
  const scale = dpi / 72;
  const quality = fmt === 'jpg' ? 0.94 : fmt === 'webp' ? 0.92 : undefined;
  const doc = await openPdf(file);
  try {
    let pageNumbers = Array.from({ length: doc.numPages }, (_, i) => i + 1);
    if (options.ranges && String(options.ranges).trim()) {
      pageNumbers = parseRanges(options.ranges, doc.numPages).flat().map((idx) => idx + 1);
    }
    const base = file.name.replace(/\.[^.]+$/, '');
    const outputs = [];
    for (let i = 0; i < pageNumbers.length; i++) {
      const n = pageNumbers[i];
      progress(i + 1, pageNumbers.length);
      const { canvas } = await renderPage(doc, n, scale);
      const padded = String(n).padStart(3, '0');
      outputs.push({ name: `${base}_Page_${padded}.${fmt}`, blob: await canvasBlob(canvas, mime, quality) });
      canvas.width = canvas.height = 0;
    }
    return outputs;
  } finally { await doc.destroy(); }
}
function buildEditableParagraphs(items, styles, pageHeight, Paragraph, TextRun, FrameAnchorType, FrameWrap) {
  const tokens = items
    .filter((item) => typeof item.str === 'string' && item.str.length > 0 && Array.isArray(item.transform))
    .map((item) => {
      const size = Math.max(7, Math.min(60, Math.hypot(item.transform[0], item.transform[1]) || item.height || 11));
      const rawFamily = styles?.[item.fontName]?.fontFamily || '';
      const cleanFamily = normalizeFontName(rawFamily);
      const fontHint = `${item.fontName || ''} ${rawFamily}`;
      return {
        text: item.str,
        x: item.transform[4],
        y: item.transform[5],
        width: item.width || item.str.length * size * 0.48,
        size,
        font: cleanFamily && !isGenericFont(cleanFamily) ? cleanFamily : undefined,
        bold: /bold|black|heavy|semibold/i.test(fontHint),
        italic: /italic|oblique/i.test(fontHint),
      };
    })
    .filter((t) => t.text.trim().length > 0);
  if (!tokens.length) return [];

  tokens.sort((a, b) => b.y - a.y || a.x - b.x);

  const lines = [];
  for (const tok of tokens) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - tok.y) <= Math.max(2.5, tok.size * 0.45)) {
      last.tokens.push(tok);
    } else {
      lines.push({ y: tok.y, size: tok.size, tokens: [tok] });
    }
  }

  // Split each visual line into separate segments when there is a column/table gap.
  const segments = [];
  for (const line of lines) {
    line.tokens.sort((a, b) => a.x - b.x);
    let seg = null;
    for (const tok of line.tokens) {
      const gap = seg ? tok.x - seg.endX : 0;
      if (!seg || gap > tok.size * 2.0) {
        if (seg) segments.push(seg);
        seg = {
          x: tok.x,
          y: line.y,
          endX: tok.x + tok.width,
          size: tok.size,
          font: tok.font,
          bold: tok.bold,
          italic: tok.italic,
          text: tok.text,
        };
      } else {
        if (gap > tok.size * 0.22 && !seg.text.endsWith(' ') && !tok.text.startsWith(' ')) seg.text += ' ';
        seg.text += tok.text;
        seg.endX = Math.max(seg.endX, tok.x + tok.width);
        seg.size = Math.max(seg.size, tok.size);
        seg.bold = seg.bold && tok.bold;
        seg.italic = seg.italic && tok.italic;
      }
    }
    if (seg) segments.push(seg);
  }

  // Group vertically stacked segments with matching left edge and style into blocks.
  const blocks = [];
  for (const seg of segments) {
    const prev = blocks.findLast((b) =>
      Math.abs(b.x - seg.x) <= 6 &&
      b.bottomY - seg.y > 0 &&
      b.bottomY - seg.y <= seg.size * 1.65 &&
      Math.abs(b.size - seg.size) <= 1 &&
      b.bold === seg.bold &&
      b.italic === seg.italic,
    );
    if (prev) {
      prev.lines.push(seg.text.trim());
      prev.bottomY = seg.y;
      prev.maxX = Math.max(prev.maxX, seg.endX);
    } else {
      blocks.push({
        x: seg.x,
        topY: seg.y,
        bottomY: seg.y,
        maxX: seg.endX,
        size: seg.size,
        font: seg.font,
        bold: seg.bold,
        italic: seg.italic,
        lines: [seg.text.trim()],
      });
    }
  }

  return blocks.filter((b) => b.lines.some(Boolean)).map((b) => {
    const boxWidth = Math.max(24, b.maxX - b.x + b.size * 0.8);
    const boxHeight = Math.max(b.size * 1.3, (b.topY - b.bottomY) + b.size * 1.4);
    const topPx = Math.max(0, pageHeight - b.topY - b.size);
    return new Paragraph({
      spacing: { before: 0, after: 0, line: Math.round(b.size * 24) },
      frame: {
        type: 'absolute',
        position: { x: Math.max(0, Math.round(b.x * 20)), y: Math.round(topPx * 20) },
        width: Math.round(boxWidth * 20),
        height: Math.round(boxHeight * 20),
        anchor: { horizontal: FrameAnchorType.PAGE, vertical: FrameAnchorType.PAGE },
        wrap: FrameWrap.NONE,
        space: { horizontal: 0, vertical: 0 },
      },
      children: b.lines.flatMap((lineText, idx) => [
        new TextRun({
          text: lineText,
          size: Math.round(b.size * 2),
          font: b.font || undefined,
          bold: b.bold,
          italics: b.italic,
          break: idx > 0 ? 1 : 0,
        }),
      ]),
    });
  });
}

/** Safely resolve a pdfjs object with a hard timeout so it can never hang. */
function getPdfObjWithTimeout(store, objId, timeoutMs = 1200) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      if (!store || typeof store.get !== 'function') return finish(null);
      if (typeof store.has === 'function' && store.has(objId)) {
        const direct = store.get(objId);
        return finish(direct || null);
      }
      store.get(objId, (obj) => finish(obj || null));
    } catch {
      finish(null);
    }
  });
}

/** Extract individual embedded image XObjects from a PDF page WITH exact CTM placement coordinates. */
export async function extractPageImages(page, maxImages = 12) {
  const images = [];
  try {
    const ops = await page.getOperatorList();
    const vp = page.getViewport({ scale: 1 });
    const pageHeightPt = vp.height || 841.89;
    const seen = new Set();
    const OPS = pdfjs.OPS || {};
    const ctmStack = [];
    let ctm = [1, 0, 0, 1, 0, 0];
    for (let i = 0; i < ops.fnArray.length && images.length < maxImages; i++) {
      const fn = ops.fnArray[i];
      if (fn === OPS.save) {
        ctmStack.push(ctm.slice());
        continue;
      }
      if (fn === OPS.restore) {
        if (ctmStack.length) ctm = ctmStack.pop();
        continue;
      }
      if (fn === OPS.transform) {
        const m = ops.argsArray[i];
        if (Array.isArray(m) && m.length === 6) {
          ctm = multiplyMatrix(ctm, m);
        }
        continue;
      }
      if (fn !== OPS.paintImageXObject && fn !== OPS.paintInlineImageXObject) continue;
      const arg = ops.argsArray[i]?.[0];
      let imgObj = null;
      if (fn === OPS.paintInlineImageXObject && arg && typeof arg === 'object') {
        imgObj = arg;
      } else if (typeof arg === 'string' && !seen.has(arg)) {
        seen.add(arg);
        imgObj = await getPdfObjWithTimeout(page.objs, arg, 1200);
        if (!imgObj) imgObj = await getPdfObjWithTimeout(page.commonObjs, arg, 400);
      } else {
        continue;
      }
      if (!imgObj || !imgObj.width || !imgObj.height) continue;
      // Skip tiny 1x1 tracking spacers
      if (imgObj.width < 12 || imgObj.height < 12) continue;
      const canvas = document.createElement('canvas');
      canvas.width = imgObj.width;
      canvas.height = imgObj.height;
      const ctx = canvas.getContext('2d');
      let drew = false;
      if (imgObj.bitmap && typeof ctx.drawImage === 'function') {
        try {
          ctx.drawImage(imgObj.bitmap, 0, 0, imgObj.width, imgObj.height);
          drew = true;
        } catch {
          drew = false;
        }
      }
      if (!drew && imgObj.data) {
        if (imgObj.kind === 1) {
          const rgba = ctx.createImageData(imgObj.width, imgObj.height);
          for (let p = 0; p < imgObj.width * imgObj.height; p++) {
            const byte = imgObj.data[p >> 3];
            const bit = (byte >> (7 - (p & 7))) & 1;
            const v = bit ? 255 : 0;
            rgba.data[p * 4] = rgba.data[p * 4 + 1] = rgba.data[p * 4 + 2] = v;
            rgba.data[p * 4 + 3] = 255;
          }
          ctx.putImageData(rgba, 0, 0);
          drew = true;
        } else if (imgObj.data.length === imgObj.width * imgObj.height * 4) {
          ctx.putImageData(new ImageData(new Uint8ClampedArray(imgObj.data), imgObj.width, imgObj.height), 0, 0);
          drew = true;
        } else if (imgObj.data.length === imgObj.width * imgObj.height * 3) {
          const rgba = ctx.createImageData(imgObj.width, imgObj.height);
          for (let p = 0, q = 0; p < imgObj.data.length; p += 3, q += 4) {
            rgba.data[q] = imgObj.data[p];
            rgba.data[q + 1] = imgObj.data[p + 1];
            rgba.data[q + 2] = imgObj.data[p + 2];
            rgba.data[q + 3] = 255;
          }
          ctx.putImageData(rgba, 0, 0);
          drew = true;
        }
      }
      if (!drew) {
        canvas.width = canvas.height = 0;
        continue;
      }
      const pngBytes = new Uint8Array(await (await canvasBlob(canvas, 'image/png')).arrayBuffer());
      const placement = ctmToTopDownBox(ctm, pageHeightPt);
      images.push({
        bytes: pngBytes,
        width: imgObj.width,
        height: imgObj.height,
        x: placement.x,
        y: placement.y,
        drawWidth: placement.drawWidth,
        drawHeight: placement.drawHeight,
        rotation: placement.rotation,
      });
      canvas.width = canvas.height = 0;
    }
  } catch {
    /* Optional image extraction — never block editable text conversion. */
  }
  return images;
}

/** Extract sequential text fill colors from the PDF operator list. */
export async function extractPageTextColors(page) {
  const colors = [];
  try {
    const ops = await page.getOperatorList();
    const OPS = pdfjs.OPS || {};
    let currentHex = '000000';
    const toHex = (r, g, b) => [r, g, b]
      .map((v) => Math.max(0, Math.min(255, Math.round(v > 1 ? v : v * 255))).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      const args = ops.argsArray[i];
      if (fn === OPS.setFillRGBColor && args) {
        if (typeof args[0] === 'string' && /^#[0-9a-f]{6}$/i.test(args[0])) {
          currentHex = args[0].slice(1).toUpperCase();
        } else if (args.length >= 3) {
          currentHex = toHex(args[0], args[1], args[2]);
        }
      } else if (fn === OPS.setFillGray && args?.length) {
        currentHex = toHex(args[0], args[0], args[0]);
      } else if (fn === OPS.setFillCMYKColor && args?.length >= 4) {
        const [c, m, y, k] = args;
        currentHex = toHex((1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k));
      } else if (fn === OPS.showText || fn === OPS.showSpacedText) {
        colors.push(currentHex);
      }
    }
  } catch {
    /* Color extraction is best-effort. */
  }
  return colors;
}

/**
 * Resolve real embedded PDF BaseFont names (e.g. TimesNewRomanPS-BoldMT, Aptos-Bold, Calibri-Bold)
 * from page.commonObjs so bold/italic/family metadata survive PDF->Word and PDF->PPTX conversions.
 */
export function enrichFontStyles(page, styles = {}) {
  const out = { ...styles };
  try {
    if (!page?.commonObjs) return out;
    for (const key of Object.keys(out)) {
      try {
        const loaded = page.commonObjs.has?.(key) ? page.commonObjs.get(key) : null;
        if (loaded?.name) {
          const base = String(loaded.name).replace(/^[A-Z]{6}\+/, '');
          const prev = out[key]?.fontFamily || '';
          // Preserve real BaseFont hint alongside generic family so extractTokens detects bold/italic/font!
          if (base && !prev.toLowerCase().includes(base.toLowerCase())) {
            out[key] = { ...out[key], fontFamily: base, originalFontFamily: prev };
          }
        }
      } catch { /* skip inaccessible font obj */ }
    }
  } catch { /* best-effort font enrichment */ }
  return out;
}

/**
 * Single-pass PDF vector graphics extractor: captures page borders, stroked/filled rectangles
 * (including rounded boxes & yellow highlights), horizontal/vertical grid segments, text fill colors,
 * and CTM-anchored images in ONE getOperatorList() pass (~3x faster than calling separately!).
 */
export async function extractPageVectorData(page, maxImages = 12) {
  const result = { pageBorder: null, rects: [], hLines: [], vLines: [], textColors: [], images: [] };
  try {
    const ops = await page.getOperatorList();
    const vp = page.getViewport({ scale: 1 });
    const pageW = vp.width || 595.28;
    const pageH = vp.height || 841.89;
    const OPS = pdfjs.OPS || {};

    const toHex = (r, g, b) => [r, g, b]
      .map((v) => Math.max(0, Math.min(255, Math.round(v > 1 ? v : v * 255))).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
    const applyPt = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

    const stack = [];
    let state = { ctm: [1, 0, 0, 1, 0, 0], fill: '000000', stroke: '000000', lw: 1 };
    const seenImgs = new Set();
    let pendingRects = [];
    let pendingLines = [];
    let curX = 0;
    let curY = 0;
    let hasCurve = false;

    const isDarkHex = (hex) => {
      if (!hex || hex.length !== 6) return false;
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      return r < 95 && g < 95 && b < 95;
    };

    const recordRect = (rect, doFill, doStroke) => {
      if (rect.w < 1 && rect.h < 1) return;
      const isPageBorder = Boolean((doStroke || rect.hollowRing) && rect.w >= pageW * 0.72 && rect.h >= pageH * 0.72 && rect.w <= pageW * 0.99 && rect.h <= pageH * 0.99);
      if (isPageBorder) {
        if (!result.pageBorder) {
          result.pageBorder = { x: rect.x, y: rect.y, w: rect.w, h: rect.h, color: doStroke ? state.stroke : state.fill, width: Math.max(0.75, state.lw) };
        }
        return;
      }
      if (rect.w >= pageW * 0.96 && rect.h >= pageH * 0.96 && (!doStroke) && state.fill === 'FFFFFF') return;
      if (rect.h <= 2.5 && rect.w >= 16) {
        result.hLines.push({ x: rect.x, y: rect.y + rect.h / 2, w: rect.w, color: doStroke ? state.stroke : state.fill });
        return;
      }
      if (rect.w <= 2.5 && rect.h >= 12) {
        result.vLines.push({ x: rect.x + rect.w / 2, y: rect.y, h: rect.h, color: doStroke ? state.stroke : state.fill });
        return;
      }
      if (rect.hollowRing) {
        const dup = result.rects.find((r) => !r.fill && r.stroke && Math.abs(r.x - rect.x) <= 18 && Math.abs(r.y - rect.y) <= 18 && Math.abs(r.w - rect.w) <= 28 && Math.abs(r.h - rect.h) <= 28);
        if (dup) {
          const minX = Math.min(dup.x, rect.x);
          const minY = Math.min(dup.y, rect.y);
          const maxX = Math.max(dup.x + dup.w, rect.x + rect.w);
          const maxY = Math.max(dup.y + dup.h, rect.y + rect.h);
          dup.x = minX; dup.y = minY; dup.w = maxX - minX; dup.h = maxY - minY;
          return;
        }
        if (result.rects.length < 180) {
          result.rects.push({
            x: rect.x,
            y: rect.y,
            w: rect.w,
            h: rect.h,
            fill: null,
            stroke: state.fill,
            strokeWidth: 1.5,
            rounded: true,
          });
        }
        return;
      }
      if (result.rects.length < 180) {
        result.rects.push({
          x: rect.x,
          y: rect.y,
          w: rect.w,
          h: rect.h,
          fill: doFill ? state.fill : null,
          stroke: doStroke ? state.stroke : null,
          strokeWidth: doStroke ? Math.max(0.5, state.lw) : 0,
          rounded: Boolean(rect.rounded),
        });
      }
    };

    const flushPath = (doFill, doStroke, subpaths = 1) => {
      if (doFill || doStroke) {
        for (const pr of pendingRects) recordRect(pr, doFill, doStroke);
        const isComplexRing = Boolean(doFill && !doStroke && isDarkHex(state.fill) && (pendingLines.length >= 12 || subpaths >= 2));
        if (!pendingRects.length && pendingLines.length >= 3 && (hasCurve || isComplexRing)) {
          const xs = pendingLines.flatMap((l) => [l.x1, l.x2]);
          const ys = pendingLines.flatMap((l) => [l.y1, l.y2]);
          const minX = Math.min(...xs);
          const maxX = Math.max(...xs);
          const minY = Math.min(...ys);
          const maxY = Math.max(...ys);
          const bw = maxX - minX;
          const bh = maxY - minY;
          if (bw >= pageW * 0.72 && bh >= pageH * 0.72 && bw <= pageW * 0.99 && bh <= pageH * 0.99) {
            recordRect({ x: minX, y: minY, w: bw, h: bh, rounded: hasCurve, hollowRing: isComplexRing }, false, true);
          } else if (bw >= 40 && bh >= 16) {
            if (isComplexRing && bw >= 60 && bh >= 28) {
              recordRect({ x: minX, y: minY, w: bw, h: bh, rounded: true, hollowRing: true }, false, true);
            } else {
              recordRect({ x: minX, y: minY, w: bw, h: bh, rounded: hasCurve }, doFill, doStroke);
            }
          } else if (bh <= 2.5 && bw >= 16) {
            result.hLines.push({ x: minX, y: (minY + maxY) / 2, w: bw, color: doStroke ? state.stroke : state.fill });
          } else if (bw <= 2.5 && bh >= 12) {
            result.vLines.push({ x: (minX + maxX) / 2, y: minY, h: bh, color: doStroke ? state.stroke : state.fill });
          }
        } else {
          for (const ln of pendingLines) {
            const dx = Math.abs(ln.x2 - ln.x1);
            const dy = Math.abs(ln.y2 - ln.y1);
            if (dy <= 2 && dx >= 16) result.hLines.push({ x: Math.min(ln.x1, ln.x2), y: (ln.y1 + ln.y2) / 2, w: dx, color: doStroke ? state.stroke : state.fill });
            else if (dx <= 2 && dy >= 12) result.vLines.push({ x: (ln.x1 + ln.x2) / 2, y: Math.min(ln.y1, ln.y2), h: dy, color: doStroke ? state.stroke : state.fill });
          }
        }
      }
      pendingRects = [];
      pendingLines = [];
      hasCurve = false;
    };

    const paintFillOps = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
    const paintStrokeOps = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);

    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      const args = ops.argsArray[i];

      if (fn === OPS.save) { stack.push({ ...state, ctm: state.ctm.slice() }); continue; }
      if (fn === OPS.restore) { if (stack.length) state = stack.pop(); continue; }
      if (fn === OPS.transform && Array.isArray(args) && args.length === 6) {
        state.ctm = multiplyMatrix(state.ctm, args);
        continue;
      }
      if (fn === OPS.setLineWidth && args?.length) { state.lw = Number(args[0]) || 1; continue; }
      if (fn === OPS.setFillRGBColor && args) {
        state.fill = (typeof args[0] === 'string' && /^#[0-9a-f]{6}$/i.test(args[0]))
          ? args[0].slice(1).toUpperCase()
          : (args.length >= 3 ? toHex(args[0], args[1], args[2]) : state.fill);
        continue;
      }
      if (fn === OPS.setStrokeRGBColor && args) {
        state.stroke = (typeof args[0] === 'string' && /^#[0-9a-f]{6}$/i.test(args[0]))
          ? args[0].slice(1).toUpperCase()
          : (args.length >= 3 ? toHex(args[0], args[1], args[2]) : state.stroke);
        continue;
      }
      if (fn === OPS.setFillGray && args?.length) { state.fill = toHex(args[0], args[0], args[0]); continue; }
      if (fn === OPS.setStrokeGray && args?.length) { state.stroke = toHex(args[0], args[0], args[0]); continue; }
      if (fn === OPS.showText || fn === OPS.showSpacedText) {
        result.textColors.push(state.fill);
        continue;
      }
      if (fn === OPS.constructPath && Array.isArray(args) && args.length >= 2) {
        if (typeof args[0] === 'number') {
          // pdfjs-dist v6+ format: [paintOp, [Float32Array(drawOpsAndCoords)], minMax]
          const paintOp = args[0];
          const buf = Array.isArray(args[1]) ? args[1][0] : args[1];
          let subpaths = 0;
          if (buf && typeof buf.length === 'number') {
            let startX = 0; let startY = 0;
            for (let k = 0; k < buf.length;) {
              const op = buf[k++];
              if (op === 0 && k + 1 < buf.length) {
                const p = applyPt(state.ctm, buf[k++], buf[k++]);
                curX = startX = p[0]; curY = startY = pageH - p[1];
                subpaths += 1;
              } else if (op === 1 && k + 1 < buf.length) {
                const p = applyPt(state.ctm, buf[k++], buf[k++]);
                const nx = p[0]; const ny = pageH - p[1];
                pendingLines.push({ x1: curX, y1: curY, x2: nx, y2: ny });
                curX = nx; curY = ny;
              } else if (op === 2 && k + 5 < buf.length) {
                k += 4;
                const p = applyPt(state.ctm, buf[k++], buf[k++]);
                const nx = p[0]; const ny = pageH - p[1];
                pendingLines.push({ x1: curX, y1: curY, x2: nx, y2: ny });
                curX = nx; curY = ny; hasCurve = true;
              } else if (op === 3 && k + 3 < buf.length) {
                k += 2;
                const p = applyPt(state.ctm, buf[k++], buf[k++]);
                const nx = p[0]; const ny = pageH - p[1];
                pendingLines.push({ x1: curX, y1: curY, x2: nx, y2: ny });
                curX = nx; curY = ny; hasCurve = true;
              } else if (op === 4) {
                pendingLines.push({ x1: curX, y1: curY, x2: startX, y2: startY });
                curX = startX; curY = startY;
              } else {
                break;
              }
            }
          }
          flushPath(paintFillOps.has(paintOp), paintStrokeOps.has(paintOp), subpaths);
          continue;
        }
        // Legacy pdfjs-dist format: [subOps[], coords[]]
        const subOps = args[0] || [];
        const coords = args[1] || [];
        let ci = 0;
        for (const sop of subOps) {
          if (sop === OPS.moveTo) {
            const p = applyPt(state.ctm, coords[ci++], coords[ci++]);
            curX = p[0]; curY = pageH - p[1];
          } else if (sop === OPS.lineTo) {
            const p = applyPt(state.ctm, coords[ci++], coords[ci++]);
            const nx = p[0]; const ny = pageH - p[1];
            pendingLines.push({ x1: curX, y1: curY, x2: nx, y2: ny });
            curX = nx; curY = ny;
          } else if (sop === OPS.curveTo) {
            ci += 4;
            const p = applyPt(state.ctm, coords[ci++], coords[ci++]);
            const nx = p[0]; const ny = pageH - p[1];
            pendingLines.push({ x1: curX, y1: curY, x2: nx, y2: ny });
            curX = nx; curY = ny; hasCurve = true;
          } else if (sop === OPS.rectangle) {
            const rx = coords[ci++]; const ry = coords[ci++]; const rw = coords[ci++]; const rh = coords[ci++];
            const p1 = applyPt(state.ctm, rx, ry);
            const p2 = applyPt(state.ctm, rx + rw, ry + rh);
            pendingRects.push({
              x: Math.min(p1[0], p2[0]),
              y: pageH - Math.max(p1[1], p2[1]),
              w: Math.abs(p2[0] - p1[0]),
              h: Math.abs(p2[1] - p1[1]),
              rounded: false,
            });
          }
        }
        continue;
      }
      if (fn === OPS.rectangle && args?.length >= 4) {
        const p1 = applyPt(state.ctm, args[0], args[1]);
        const p2 = applyPt(state.ctm, args[0] + args[2], args[1] + args[3]);
        pendingRects.push({
          x: Math.min(p1[0], p2[0]),
          y: pageH - Math.max(p1[1], p2[1]),
          w: Math.abs(p2[0] - p1[0]),
          h: Math.abs(p2[1] - p1[1]),
          rounded: false,
        });
        continue;
      }
      if (fn === OPS.stroke || fn === OPS.closeStroke) { flushPath(false, true); continue; }
      if (fn === OPS.fill || fn === OPS.eoFill) { flushPath(true, false); continue; }
      if (fn === OPS.fillStroke || fn === OPS.eoFillStroke || fn === OPS.closeFillStroke || fn === OPS.closeEOFillStroke) { flushPath(true, true); continue; }
      if (fn === OPS.endPath) { flushPath(false, false); continue; }

      if ((fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) && result.images.length < maxImages) {
        const arg = args?.[0];
        let imgObj = null;
        if (fn === OPS.paintInlineImageXObject && arg && typeof arg === 'object') imgObj = arg;
        else if (typeof arg === 'string' && !seenImgs.has(arg)) {
          seenImgs.add(arg);
          imgObj = await getPdfObjWithTimeout(page.objs, arg, 1500);
          if (!imgObj) imgObj = await getPdfObjWithTimeout(page.commonObjs, arg, 500);
        }
        if (!imgObj || imgObj.width < 12 || imgObj.height < 12) continue;
        const canvas = document.createElement('canvas');
        canvas.width = imgObj.width; canvas.height = imgObj.height;
        const ctx = canvas.getContext('2d');
        let drew = false;
        if (imgObj.bitmap && typeof ctx.drawImage === 'function') {
          try { ctx.drawImage(imgObj.bitmap, 0, 0, imgObj.width, imgObj.height); drew = true; } catch { drew = false; }
        }
        if (!drew && imgObj.data) {
          if (imgObj.kind === 1) {
            const rgba = ctx.createImageData(imgObj.width, imgObj.height);
            for (let p = 0; p < imgObj.width * imgObj.height; p++) {
              const byte = imgObj.data[p >> 3];
              const bit = (byte >> (7 - (p & 7))) & 1;
              const v = bit ? 255 : 0;
              rgba.data[p * 4] = rgba.data[p * 4 + 1] = rgba.data[p * 4 + 2] = v;
              rgba.data[p * 4 + 3] = 255;
            }
            ctx.putImageData(rgba, 0, 0);
            drew = true;
          } else if (imgObj.data.length === imgObj.width * imgObj.height * 4) {
            ctx.putImageData(new ImageData(new Uint8ClampedArray(imgObj.data), imgObj.width, imgObj.height), 0, 0);
            drew = true;
          } else if (imgObj.data.length === imgObj.width * imgObj.height * 3) {
            const rgba = ctx.createImageData(imgObj.width, imgObj.height);
            for (let p = 0, q = 0; p < imgObj.data.length; p += 3, q += 4) {
              rgba.data[q] = imgObj.data[p]; rgba.data[q + 1] = imgObj.data[p + 1]; rgba.data[q + 2] = imgObj.data[p + 2]; rgba.data[q + 3] = 255;
            }
            ctx.putImageData(rgba, 0, 0);
            drew = true;
          }
        }
        if (drew) {
          const pngBytes = new Uint8Array(await (await canvasBlob(canvas, 'image/png')).arrayBuffer());
          const placement = ctmToTopDownBox(state.ctm, pageH);
          result.images.push({
            bytes: pngBytes, width: imgObj.width, height: imgObj.height,
            x: placement.x, y: placement.y, drawWidth: placement.drawWidth, drawHeight: placement.drawHeight, rotation: placement.rotation,
          });
        }
        canvas.width = canvas.height = 0;
      }
    }

    // Synthesize page border from 4 outer lines (common in Word/iLovePDF exports like Karpagam page 2).
    if (!result.pageBorder && result.hLines.length >= 2 && result.vLines.length >= 2) {
      const topLine = result.hLines.find((l) => l.y < pageH * 0.14 && l.w >= pageW * 0.72);
      const botLine = result.hLines.find((l) => l.y > pageH * 0.86 && l.w >= pageW * 0.72);
      const leftLine = result.vLines.find((l) => l.x < pageW * 0.14 && l.h >= pageH * 0.72);
      const rightLine = result.vLines.find((l) => l.x > pageW * 0.86 && l.h >= pageH * 0.72);
      if (topLine && botLine && leftLine && rightLine) {
        result.pageBorder = {
          x: leftLine.x,
          y: topLine.y,
          w: Math.max(100, rightLine.x - leftLine.x),
          h: Math.max(100, botLine.y - topLine.y),
          color: topLine.color || '000000',
          width: 1,
        };
        result.hLines = result.hLines.filter((l) => !(l.w >= pageW * 0.72 && (l.y < pageH * 0.14 || l.y > pageH * 0.86)));
        result.vLines = result.vLines.filter((l) => !(l.h >= pageH * 0.72 && (l.x < pageW * 0.14 || l.x > pageW * 0.86)));
      }
    }
  } catch { /* vector extraction is best-effort and never blocks conversion */ }
  return result;
}

export async function pdfToWord(file, progress = () => {}, mode = 'layout') {
  const docxLib = await import('docx');
  const {
    Document,
    Packer,
    Paragraph,
    TextRun,
    Header,
    Footer,
    AlignmentType,
    SectionType,
    FrameAnchorType,
    FrameWrap,
  } = docxLib;
  const source = await openPdf(file);
  try {
    // Pass 1: Read PDF page structures, tokens, and detect document type + repeated headers/footers.
    const rawPages = [];
    let hasAnyDigitalText = false;
    for (let n = 1; n <= source.numPages; n++) {
      progress(n, source.numPages * 2);
      const page = await source.getPage(n);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const rawItems = content.items || [];
      const styles = enrichFontStyles(page, content.styles || {});
      // Single-pass operator-list extraction (~3x faster + captures page borders, rounded boxes, highlights, grid lines & CTM images!)
      const vectorData = await extractPageVectorData(page);
      const pageColors = vectorData.textColors;
      let colorIdx = 0;
      const items = rawItems.map((item) => {
        if (!item?.str?.trim()) return item;
        const hex = pageColors[colorIdx++];
        if (!item.color && hex && hex !== '000000') {
          return {
            ...item,
            color: [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)],
          };
        }
        return item;
      });
      const pageImages = vectorData.images;
      const pageType = classifyPdfPage(items, pageImages.length);
      if (pageType !== 'scanned') hasAnyDigitalText = true;
      rawPages.push({
        number: n,
        width: viewport.width,
        height: viewport.height,
        items,
        styles,
        tokens: extractTokens(items, styles),
        pageImages,
        vectorData,
        pageType,
      });
      page.cleanup();
    }

    const hf = detectHeadersFooters(rawPages.map((p) => ({ tokens: p.tokens, height: p.height })));

    // Pass 2: Reconstruct genuine editable Word sections.
    const sections = [];
    for (let idx = 0; idx < rawPages.length; idx++) {
      const rp = rawPages[idx];
      progress(rawPages.length + idx + 1, rawPages.length * 2);
      const pageWidthTwips = Math.round(rp.width * 20);
      const pageHeightTwips = Math.round(rp.height * 20);

      const headerObj = hf.headerSample
        ? { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: hf.headerSample, size: 18, color: '6B7280' })] })] }) }
        : undefined;
      const footerObj = hf.footerSample
        ? { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: hf.footerSample, size: 18, color: '6B7280' })] })] }) }
        : undefined;

      // Both 'editable' and 'layout' modes share the exact same structured
      // document model so tables, images, fonts, colors and headings are NEVER lost.
      // 'editable' flows naturally; 'layout' preserves exact PDF block coordinates.
      const analysis = analyzePdfPage(rp.items, rp.styles, rp.width, rp.height, hf, rp.vectorData);
      const contentWidthTwips = Math.max(2400, pageWidthTwips - analysis.margins.left - analysis.margins.right);
      const children = mode === 'layout'
        ? buildPositionedLayoutDocxChildren(analysis, docxLib, contentWidthTwips, rp.height, rp.pageImages)
        : buildStructuredDocxChildren(analysis, docxLib, contentWidthTwips, rp.pageImages);

      if (!children.length) {
        // Explicit notice for scanned pages when no OCR model is bundled locally.
        children.push(new Paragraph({
          spacing: { before: 120, after: 120 },
          children: [new TextRun({ text: `[Page ${rp.number} appears to be a scanned image with no selectable text layer.]`, italics: true, size: 22, color: '6B7280' })],
        }));
      }

      const pageBorderSpec = analysis.pageBorder && docxLib.BorderStyle
        ? {
            style: docxLib.BorderStyle.SINGLE,
            size: Math.max(6, Math.round((analysis.pageBorder.width || 1) * 8)),
            color: analysis.pageBorder.color || '111827',
            space: 18,
          }
        : null;

      sections.push({
        properties: {
          type: idx === 0 ? SectionType.CONTINUOUS : SectionType.NEXT_PAGE,
          page: {
            size: { width: pageWidthTwips, height: pageHeightTwips },
            margin: analysis.margins,
            ...(pageBorderSpec
              ? {
                  borders: {
                    pageBorders: {
                      offsetFrom: docxLib.PageBorderOffsetFrom?.PAGE,
                    },
                    pageBorderTop: pageBorderSpec,
                    pageBorderBottom: pageBorderSpec,
                    pageBorderLeft: pageBorderSpec,
                    pageBorderRight: pageBorderSpec,
                  },
                }
              : {}),
          },
        },
        headers: headerObj,
        footers: footerObj,
        children,
      });
    }

    const blob = await Packer.toBlob(new Document({ creator: 'DOCVIEWER', title: file.name, sections }));
    const validation = await validateGeneratedDocx(blob, { expectText: hasAnyDigitalText });
    if (!validation.valid) {
      throw new Error(`Generated DOCX failed validation: ${validation.errors.join(' ')}`);
    }
    return blob;
  } finally { await source.destroy(); }
}
const COMPRESS_PROFILES = {
  low: { scale: 1.9, quality: 0.88 },
  high: { scale: 1.65, quality: 0.78 },
  recommended: { scale: 1.25, quality: 0.65 },
  extreme: { scale: 0.95, quality: 0.42 },
};

async function rasterCompress(source, profile, progress = () => {}) {
  const out = await PDFDocument.create();
  for (let n = 1; n <= source.numPages; n++) {
    progress(n, source.numPages);
    const { canvas, width, height } = await renderPage(source, n, profile.scale);
    try {
      const image = await out.embedJpg(await (await canvasBlob(canvas, 'image/jpeg', profile.quality)).arrayBuffer());
      out.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
    } finally {
      canvas.width = canvas.height = 0;
    }
  }
  return pdfBlob(await out.save());
}

/**
 * Compress a PDF with honest reporting and optional target byte size.
 * Always tries lossless QPDF first for 'lossless' or 'target' mode so searchable text is preserved when possible.
 */
export async function compressPdfWithReport(file, level = 'recommended', progress = () => {}, options = {}) {
  const originalSize = file.size || 0;
  const targetBytes = level === 'target' ? Math.max(1024, Number(options.targetBytes) || 0) : 0;

  if (level === 'lossless') {
    progress(1, 1);
    const { processQpdf } = await import('./qpdf');
    const blob = await processQpdf(file, 'compress');
    const keptOriginal = blob.size >= originalSize;
    const finalBlob = keptOriginal ? file : blob;
    return {
      blob: finalBlob,
      originalSize,
      compressedSize: finalBlob.size,
      savedBytes: Math.max(0, originalSize - finalBlob.size),
      savedPercent: originalSize > 0 ? Math.max(0, Math.round((1 - finalBlob.size / originalSize) * 100)) : 0,
      losslessUsed: true,
      targetBytes: 0,
      achievedTarget: true,
      note: keptOriginal ? 'This file is already optimized with lossless compression. Original kept unchanged.' : '',
    };
  }

  if (level === 'target' && targetBytes > 0) {
    if (originalSize <= targetBytes) {
      progress(1, 1);
      return {
        blob: file,
        originalSize,
        compressedSize: originalSize,
        savedBytes: 0,
        savedPercent: 0,
        losslessUsed: true,
        targetBytes,
        achievedTarget: true,
        note: 'File is already within the requested target size; original kept unchanged.',
      };
    }
    // 1. Try lossless first to preserve searchable text if it already meets the target.
    try {
      const { processQpdf } = await import('./qpdf');
      const losslessBlob = await processQpdf(file, 'compress');
      if (losslessBlob.size <= targetBytes && losslessBlob.size < originalSize) {
        progress(1, 1);
        return {
          blob: losslessBlob,
          originalSize,
          compressedSize: losslessBlob.size,
          savedBytes: originalSize - losslessBlob.size,
          savedPercent: Math.round((1 - losslessBlob.size / originalSize) * 100),
          losslessUsed: true,
          targetBytes,
          achievedTarget: true,
          note: 'Target size met losslessly — searchable text preserved.',
        };
      }
    } catch { /* fall through to adaptive raster profiles */ }

    const source = await openPdf(file);
    try {
      const ladder = [
        { scale: 1.65, quality: 0.78 },
        { scale: 1.3, quality: 0.65 },
        { scale: 1.05, quality: 0.5 },
        { scale: 0.85, quality: 0.38 },
        { scale: 0.7, quality: 0.28 },
      ];
      let best = file;
      let achieved = false;
      for (const step of ladder) {
        const candidate = await rasterCompress(source, step, progress);
        if (candidate.size < best.size) best = candidate;
        if (candidate.size <= targetBytes) {
          achieved = true;
          best = candidate;
          break;
        }
      }
      const keptOriginal = best === file;
      return {
        blob: best,
        originalSize,
        compressedSize: best.size,
        savedBytes: Math.max(0, originalSize - best.size),
        savedPercent: originalSize > 0 ? Math.max(0, Math.round((1 - best.size / originalSize) * 100)) : 0,
        losslessUsed: false,
        targetBytes,
        achievedTarget: achieved,
        note: achieved
          ? 'Target size achieved by optimizing page images. Choose Lossless to keep searchable text.'
          : keptOriginal
            ? 'Could not reach target size without severe quality loss; original kept unchanged.'
            : 'Closest acceptable size produced without severe distortion; target size could not be met fully.',
      };
    } finally {
      await source.destroy();
    }
  }

  const profile = COMPRESS_PROFILES[level] || COMPRESS_PROFILES.recommended;
  const source = await openPdf(file);
  try {
    const blob = await rasterCompress(source, profile, progress);
    const keptOriginal = blob.size >= originalSize;
    const finalBlob = keptOriginal ? file : blob;
    return {
      blob: finalBlob,
      originalSize,
      compressedSize: finalBlob.size,
      savedBytes: Math.max(0, originalSize - finalBlob.size),
      savedPercent: originalSize > 0 ? Math.max(0, Math.round((1 - finalBlob.size / originalSize) * 100)) : 0,
      losslessUsed: false,
      targetBytes: 0,
      achievedTarget: true,
      note: keptOriginal ? 'This file is already smaller than the re-encoded output. Original kept unchanged.' : '',
    };
  } finally {
    await source.destroy();
  }
}

export async function compressPdf(file, level = 'recommended', progress = () => {}, options = {}) {
  return (await compressPdfWithReport(file, level, progress, options)).blob;
}
export async function editPdf(file, edits, progress = () => {}) {
  const source = await PDFDocument.load(await file.arrayBuffer());
  const rendered = await openPdf(file);
  try {
    for (let n = 1; n <= rendered.numPages; n++) {
      progress(n, rendered.numPages);
      const marks = edits[n] || [];
      if (!marks.length) continue;

      const pdfPage = source.getPage(n - 1);
      const pageView = await rendered.getPage(n);
      const viewport = pageView.getViewport({ scale: 1 });
      const scale = Math.min(3, Math.sqrt(12000000 / (viewport.width * viewport.height)));
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width * scale);
      canvas.height = Math.ceil(viewport.height * scale);
      const ctx = canvas.getContext('2d');
      ctx.scale(scale, scale);
      for (const mark of marks) {
        ctx.save();
        ctx.fillStyle = mark.color || '#111111';
        ctx.strokeStyle = mark.color || '#111111';
        ctx.lineWidth = mark.size || 2;
        if (mark.kind === 'draw' && mark.points?.length) {
          ctx.beginPath();
          mark.points.forEach(([x, y], i) => i
            ? ctx.lineTo(x * viewport.width, y * viewport.height)
            : ctx.moveTo(x * viewport.width, y * viewport.height));
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.stroke();
        }
        if (mark.kind === 'highlight') {
          ctx.globalAlpha = 0.32;
          ctx.fillStyle = mark.color || '#ffd400';
          ctx.fillRect(mark.x * viewport.width, mark.y * viewport.height, mark.w * viewport.width, mark.h * viewport.height);
        }
        if (mark.kind === 'replace') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(mark.x * viewport.width, mark.y * viewport.height, mark.w * viewport.width, mark.h * viewport.height);
        }
        if (mark.kind === 'underline' || mark.kind === 'strike') {
          const y = (mark.kind === 'underline' ? mark.y + mark.h : mark.y + mark.h / 2) * viewport.height;
          ctx.strokeStyle = mark.color || '#111111';
          ctx.lineWidth = Math.max(1.5, (mark.size || 14) / 6);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(mark.x * viewport.width, y);
          ctx.lineTo((mark.x + mark.w) * viewport.width, y);
          ctx.stroke();
        }
        if (mark.kind === 'text' || mark.kind === 'replace') {
          ctx.fillStyle = mark.color || '#111111';
          ctx.font = `${mark.size || 14}px "Nirmala UI", "Noto Sans", sans-serif`;
          ctx.textBaseline = 'top';
          String(mark.text).split('\n').forEach((line, i) => {
            ctx.fillText(line, mark.x * viewport.width, mark.y * viewport.height + i * (mark.size || 14) * 1.25);
          });
        }
        ctx.restore();
      }

      const image = await source.embedPng(await (await canvasBlob(canvas, 'image/png')).arrayBuffer());
      const crop = pdfPage.getCropBox();
      const rotation = ((pdfPage.getRotation().angle % 360) + 360) % 360;
      const rotated = rotation === 90 || rotation === 270;
      const drawWidth = rotated ? crop.height : crop.width;
      const drawHeight = rotated ? crop.width : crop.height;
      const placement = rotation === 90
        ? { x: crop.x, y: crop.y + crop.height }
        : rotation === 180
          ? { x: crop.x + crop.width, y: crop.y + crop.height }
          : rotation === 270
            ? { x: crop.x + crop.width, y: crop.y }
            : { x: crop.x, y: crop.y };
      pdfPage.drawImage(image, {
        ...placement,
        width: drawWidth,
        height: drawHeight,
        rotate: degrees(-rotation),
      });
      canvas.width = canvas.height = 0;
      pageView.cleanup();
    }
    return pdfBlob(await source.save());
  } finally { await rendered.destroy(); }
}

/** Extract all embedded images from a PDF as individual PNG files (never full-page screenshots). */
export async function extractAllPdfImages(file, progress = () => {}) {
  const doc = await openPdf(file);
  const outputs = [];
  const base = (file.name || 'Document').replace(/\.[^.]+$/, '');
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      progress(n, doc.numPages);
      const page = await doc.getPage(n);
      const imgs = await extractPageImages(page, 24);
      imgs.forEach((img, idx) => {
        const padded = String(outputs.length + 1).padStart(3, '0');
        outputs.push({
          name: `${base}_Image_${padded}_p${n}_${idx + 1}.png`,
          blob: new Blob([img.bytes], { type: 'image/png' }),
        });
      });
      page.cleanup();
    }
    if (!outputs.length) {
      throw new Error('No embedded images were found in this PDF.');
    }
    return outputs;
  } finally {
    await doc.destroy();
  }
}

/** Remove truly blank pages (no selectable text and >= 99.5% near-white pixels) losslessly. */
export async function removeBlankPdfPages(file, progress = () => {}) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const doc = await openPdf(file);
  const keepIndices = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      progress(n, doc.numPages);
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const hasText = (content.items || []).some((it) => typeof it?.str === 'string' && it.str.trim().length > 0);
      if (hasText) {
        keepIndices.push(n - 1);
        page.cleanup();
        continue;
      }
      const { canvas } = await renderPage(doc, n, 0.2);
      const ctx = canvas.getContext('2d');
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let nonWhite = 0;
      const total = canvas.width * canvas.height;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) nonWhite += 1;
      }
      canvas.width = canvas.height = 0;
      page.cleanup();
      if (nonWhite / Math.max(1, total) >= 0.005) keepIndices.push(n - 1);
    }
    if (!keepIndices.length) throw new Error('All pages appear blank — nothing removed.');
    if (keepIndices.length === doc.numPages) throw new Error('No blank pages were detected in this PDF.');
    const src = await PDFDocument.load(bytes);
    const out = await PDFDocument.create();
    const copied = await out.copyPages(src, keepIndices);
    copied.forEach((p) => out.addPage(p));
    return {
      blob: pdfBlob(await out.save()),
      removed: doc.numPages - keepIndices.length,
      kept: keepIndices.length,
    };
  } finally {
    await doc.destroy();
  }
}
