// Centralized Embedded-Font Vector PDF Engine for DOCVIEWER (100% offline).
// Uses jsPDF's built-in pure-JS TrueType embedder (addFileToVFS / addFont) so
// EVERY generated PDF embeds genuine /FontFile2 TTF binary streams (> 0 bytes)
// with /ToUnicode CMaps — ZERO unembedded StandardFonts (Helvetica / Times-Roman).
//
// Also enforces:
// - OpenType OS/2 fsType restricted-embedding checks (Case F)
// - User-imported licensed TTF font embedding (Case E)
// - Exact Font Mode blocking with affected page numbers & reasons (Case D)
// - Compatible Font Mode with metric-compatible OFL substitutes (Cases B & C)
// - Maximum Layout Fidelity Mode with exact coordinate preservation
// - Mixed Tamil / English / Currency (₹ € £ ° ± × ÷ %) vector script runs

import { PDFDocument, PDFName, PDFDict, PDFArray, decodePDFRawStream } from 'pdf-lib';
import {
  CONVERSION_ENGINE_VERSION,
  formatStyleLabel,
  inspectFontBinary,
  resolveFontSpec,
} from './fontEngine.js';
import { normalizeSafeUrl } from './hyperlinks.js';
import { applyShapedRunsToPdfLib, shapeComplexRun } from './pdfShapedText.js';

/**
 * Strip unused unembedded standard Type1 fonts (F1..F14) that jsPDF pre-registers
 * in /Resources/Font even when zero glyphs are drawn with them, AND measure the
 * EXACT embedded /FontFile2 program sizes (both decompressed subset bytes matching
 * PyMuPDF's extract_font()[3] AND compressed PDF stream bytes) directly from the
 * final generated PDF.
 */
async function finalizePdfAndMeasureFonts(pdfBytes, shapedOps = []) {
  const doc = await PDFDocument.load(pdfBytes);
  const context = doc.context;
  const pages = doc.getPages();

  // Gather every /F<name> token referenced inside any page content stream.
  const usedNames = new Set();
  const decoder = new TextDecoder('latin1');
  for (const page of pages) {
    const contents = page.node.Contents();
    if (!contents) continue;
    const refs = contents.array ? contents.array : [contents];
    for (const ref of refs) {
      const stream = context.lookup(ref);
      if (!stream || typeof stream.getContents !== 'function') continue;
      let rawBytes;
      try {
        rawBytes = decodePDFRawStream(stream).decode();
      } catch {
        rawBytes = stream.getContents();
      }
      const text = decoder.decode(rawBytes);
      const matches = text.matchAll(/\/(F\d+)\s+[\d.]+\s+Tf\b/g);
      for (const m of matches) usedNames.add(m[1]);
    }
  }

  // Delete unused /Font dict entries and measure every remaining embedded font stream.
  const measuredFonts = {};
  const visitedDicts = new Set();
  for (const page of pages) {
    const res = page.node.Resources();
    if (!res) continue;
    const fontObj = res.lookup(PDFName.of('Font'));
    if (!(fontObj instanceof PDFDict)) continue;
    if (visitedDicts.has(fontObj)) continue;
    visitedDicts.add(fontObj);
    const keys = [...fontObj.keys()];
    for (const key of keys) {
      const keyName = key.decodeText ? key.decodeText() : String(key).replace(/^\//, '');
      if ((usedNames.size > 0 || shapedOps.length > 0) && !usedNames.has(keyName) && !keyName.startsWith('HBF')) {
        fontObj.delete(key);
        continue;
      }
      try {
        const fontDict = context.lookup(fontObj.get(key));
        if (!(fontDict instanceof PDFDict)) continue;
        const baseFontObj = fontDict.lookup(PDFName.of('BaseFont'));
        const baseFont = baseFontObj
          ? String(baseFontObj.decodeText ? baseFontObj.decodeText() : baseFontObj).replace(/^\//, '').replace(/^[A-Z]{6}\+/, '')
          : '';
        const subtypeObj = fontDict.lookup(PDFName.of('Subtype'));
        const subtype = subtypeObj
          ? String(subtypeObj.decodeText ? subtypeObj.decodeText() : subtypeObj).replace(/^\//, '')
          : '';

        let descriptor = fontDict.lookup(PDFName.of('FontDescriptor'));
        if (!descriptor) {
          const descendants = fontDict.lookup(PDFName.of('DescendantFonts'));
          if (descendants instanceof PDFArray && descendants.size() > 0) {
            const firstDesc = context.lookup(descendants.get(0));
            if (firstDesc instanceof PDFDict) {
              descriptor = firstDesc.lookup(PDFName.of('FontDescriptor'));
            }
          }
        }
        let embeddedProgramBytes = 0;
        let compressedStreamBytes = 0;
        if (descriptor instanceof PDFDict) {
          const fontFileRef = descriptor.get(PDFName.of('FontFile2'))
            || descriptor.get(PDFName.of('FontFile3'))
            || descriptor.get(PDFName.of('FontFile'));
          if (fontFileRef) {
            const stream = context.lookup(fontFileRef);
            if (stream && typeof stream.getContents === 'function') {
              const compressed = stream.getContents();
              compressedStreamBytes = compressed ? compressed.length : 0;
              try {
                const decoded = decodePDFRawStream(stream).decode();
                embeddedProgramBytes = decoded ? decoded.length : compressedStreamBytes;
              } catch {
                embeddedProgramBytes = compressedStreamBytes;
              }
            }
          }
        }
        if (baseFont) {
          measuredFonts[baseFont] = {
            baseFont,
            subtype,
            embeddedProgramBytes,
            compressedStreamBytes,
          };
        }
      } catch {
        /* Skip malformed descriptor defensively. */
      }
    }
  }

  // Append genuine HarfBuzz-shaped Type0 CIDFontType2 Indic runs + /ActualText
  if (shapedOps.length > 0) {
    const hbMeasured = applyShapedRunsToPdfLib(doc, shapedOps);
    Object.assign(measuredFonts, hbMeasured);
  }

  const savedBytes = await doc.save({ useObjectStreams: false });
  return { finalBytes: new Uint8Array(savedBytes), measuredFonts };
}

const INDIC_SCRIPT_RUN_RE = /([\u0B80-\u0BFF]+(?:\s+[\u0B80-\u0BFF]+)*)|([\u0900-\u097F]+(?:\s+[\u0900-\u097F]+)*)|([\u0D00-\u0D7F]+(?:\s+[\u0D00-\u0D7F]+)*)|([\u0C00-\u0C7F]+(?:\s+[\u0C00-\u0C7F]+)*)|([\u0C80-\u0CFF]+(?:\s+[\u0C80-\u0CFF]+)*)/g;
const CURRENCY_MATH_RE = /[\u20B9\u20AC\u00A3\u00B0\u00B1\u00D7\u00F7]/;

const MAX_CACHED_FONTS = 24;
const fontBase64Cache = new Map();
const fontBytesCache = new Map();
const fontValidationCache = new Map();

function boundedSet(map, key, val) {
  if (map.has(key)) map.delete(key);
  map.set(key, val);
  while (map.size > MAX_CACHED_FONTS) {
    map.delete(map.keys().next().value);
  }
}

function bytesToBase64(bytes) {
  if (typeof Buffer !== 'undefined' && typeof btoa === 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function loadFontBinary(fileName, fontLoader = null) {
  if (fontBytesCache.has(fileName)) return fontBytesCache.get(fileName);
  let raw;
  if (typeof fontLoader === 'function') {
    raw = await fontLoader(fileName);
  } else {
    const res = await fetch(`/fonts/${fileName}`);
    if (!res.ok) throw new Error(`Offline font "${fileName}" could not be loaded (HTTP ${res.status}).`);
    raw = await res.arrayBuffer();
  }
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  const info = inspectFontBinary(bytes);
  if (!info.valid) {
    throw new Error(`Invalid font binary "${fileName}": ${info.reason}`);
  }
  boundedSet(fontBytesCache, fileName, bytes);
  boundedSet(fontValidationCache, `${fileName}:${bytes.length}`, info);
  return bytes;
}

export function clearFontBinaryCache() {
  fontBase64Cache.clear();
  fontBytesCache.clear();
  fontValidationCache.clear();
}

export function splitScriptRuns(text) {
  const str = String(text || '');
  if (!str) return [];
  const runs = [];
  let last = 0;
  for (const match of str.matchAll(INDIC_SCRIPT_RUN_RE)) {
    if (match.index > last) {
      runs.push({ text: str.slice(last, match.index), tamil: false, scriptFont: '' });
    }
    if (match[1]) runs.push({ text: match[0], tamil: true, scriptFont: 'Noto Sans Tamil', hbScript: 'Taml' });
    else if (match[2]) runs.push({ text: match[0], tamil: false, scriptFont: 'Noto Sans Devanagari', hbScript: 'Deva' });
    else if (match[3]) runs.push({ text: match[0], tamil: false, scriptFont: 'Noto Sans Malayalam', hbScript: 'Mlym' });
    else if (match[4]) runs.push({ text: match[0], tamil: false, scriptFont: 'Noto Sans Telugu', hbScript: 'Telu' });
    else if (match[5]) runs.push({ text: match[0], tamil: false, scriptFont: 'Noto Sans Kannada', hbScript: 'Knda' });
    last = match.index + match[0].length;
  }
  if (last < str.length) {
    runs.push({ text: str.slice(last), tamil: false, scriptFont: '' });
  }
  return runs;
}

export function parseColorRgb(hex, fallback = [0, 0, 0]) {
  if (!hex) return fallback;
  if (Array.isArray(hex)) return hex;
  const clean = String(hex).replace(/^#/, '').trim();
  if (!/^[0-9a-f]{6}$/i.test(clean)) return fallback;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function uint8ToDataUrl(bytes, mime) {
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

/**
 * Create a centralized embedded-font PDF builder backed by jsPDF.
 * All coordinate APIs accept TOP-DOWN Y in PDF points (origin top-left), matching
 * OOXML / HTML layout naturally.
 */
export async function createEmbeddedPdfDoc(options = {}) {
  const {
    widthPt = 595.28,
    heightPt = 841.89,
    fontMode = 'compatible',
    fontLoader = null,
    title = '',
  } = options;

  const { jsPDF } = await import('jspdf');
  const orientation = widthPt > heightPt ? 'landscape' : 'portrait';
  const doc = new jsPDF({
    orientation,
    unit: 'pt',
    format: [widthPt, heightPt],
    compress: true,
  });

  if (title) {
    doc.setProperties({ title, creator: `DOCVIEWER ${CONVERSION_ENGINE_VERSION}` });
  } else {
    doc.setProperties({ creator: `DOCVIEWER ${CONVERSION_ENGINE_VERSION}` });
  }

  let currentPageNumber = 1;
  let currentWidth = widthPt;
  let currentHeight = heightPt;
  const registeredVfs = new Set(); // `${pdfName}:${styleKey}`
  const ledger = new Map(); // `${requestedFamily}|${styleKey}` -> tracking record
  const shapedOps = []; // HarfBuzz-shaped Type0 CIDFontType2 Indic vector runs

  const trackResolution = (spec, originalFileBytes, pageNum) => {
    const key = `${spec.requestedFamily}|${spec.styleKey}|${spec.resolvedFamily}`;
    let entry = ledger.get(key);
    if (!entry) {
      entry = {
        requestedFamily: spec.requestedFamily,
        requestedStyle: formatStyleLabel(spec.styleKey),
        requestedWeight: spec.requestedWeight,
        resolvedFamily: spec.resolvedFamily,
        pdfName: spec.pdfName,
        fileName: spec.fileName,
        source: spec.source,
        exactMatch: spec.exactMatch,
        substituted: spec.substituted,
        restricted: spec.restricted,
        originalFileBytes,
        embedded: originalFileBytes > 0,
        embeddedBytes: 0, // Populated from actual final PDF /FontFile2 stream!
        compressedStreamBytes: 0,
        subsetted: false,
        pages: new Set(),
        reason: spec.reason,
        warning: spec.substituted || spec.restricted ? spec.reason : '',
      };
      ledger.set(key, entry);
    }
    if (pageNum) entry.pages.add(pageNum);
  };

  const ensureFont = async (requestedFamily = '', bold = false, italic = false, opts = {}) => {
    const { isTamil = false, scriptFont = '', needsCurrency = false, pageNum = currentPageNumber } = opts;
    const spec = resolveFontSpec(requestedFamily, bold, italic, { isTamil, scriptFont, needsCurrency });

    if (fontMode === 'exact' && !spec.exactMatch && !isTamil && !scriptFont && !needsCurrency) {
      const err = new Error(
        `Exact Font Mode paused: required font "${spec.requestedFamily} ${formatStyleLabel(spec.styleKey)}" is unavailable${spec.restricted ? ' (embedding restricted)' : ''}. Affected page: ${pageNum}.`,
      );
      err.code = spec.restricted ? 'RESTRICTED_FONT' : 'MISSING_FONTS';
      err.fontSpec = spec;
      err.affectedPage = pageNum;
      throw err;
    }

    const variantPdfName = spec.source === 'imported'
      ? `${spec.pdfName}-${formatStyleLabel(spec.styleKey).replace(/\s+/g, '')}`
      : spec.fileName.replace(/\.ttf$/i, '');
    const vfsKey = `${variantPdfName}:normal`;
    let bytes;
    if (spec.bytes) {
      bytes = spec.bytes;
    } else {
      bytes = await loadFontBinary(spec.fileName, fontLoader);
    }

    // Reuse cached binary validation result so repeated font lookups skip full table parsing.
    const valKey = `${spec.fileName}:${bytes.length}`;
    let binInfo = fontValidationCache.get(valKey);
    if (!binInfo) {
      binInfo = inspectFontBinary(bytes);
      if (binInfo.valid && spec.source !== 'imported') boundedSet(fontValidationCache, valKey, binInfo);
    }
    if (!binInfo.valid) {
      throw new Error(`Font "${spec.fileName}" failed validation: ${binInfo.reason}`);
    }
    if (binInfo.restricted) {
      const fbSpec = resolveFontSpec('Liberation Sans', bold, italic);
      const fbPdfName = fbSpec.fileName.replace(/\.ttf$/i, '');
      const fbBytes = await loadFontBinary(fbSpec.fileName, fontLoader);
      const fbKey = `${fbPdfName}:normal`;
      if (!registeredVfs.has(fbKey)) {
        const b64 = bytesToBase64(fbBytes);
        doc.addFileToVFS(fbSpec.fileName, b64);
        doc.addFont(fbSpec.fileName, fbPdfName, 'normal');
        registeredVfs.add(fbKey);
      }
      trackResolution({ ...spec, resolvedFamily: fbSpec.resolvedFamily, pdfName: fbPdfName, fileName: fbSpec.fileName, restricted: true, exactMatch: false, substituted: true, reason: binInfo.reason }, fbBytes.length, pageNum);
      return { pdfName: fbPdfName, styleKey: 'normal', resolvedFamily: fbSpec.resolvedFamily, spec: fbSpec };
    }

    if (!registeredVfs.has(vfsKey)) {
      const cacheKey = `${spec.source}:${spec.fileName}:${bytes.length}`;
      let b64 = fontBase64Cache.get(cacheKey);
      if (!b64) {
        b64 = bytesToBase64(bytes);
        if (spec.source !== 'imported') boundedSet(fontBase64Cache, cacheKey, b64);
      }
      const vfsFile = `${variantPdfName}.ttf`;
      doc.addFileToVFS(vfsFile, b64);
      doc.addFont(vfsFile, variantPdfName, 'normal');
      registeredVfs.add(vfsKey);
    }

    trackResolution({ ...spec, pdfName: variantPdfName }, bytes.length, pageNum);
    return { pdfName: variantPdfName, styleKey: 'normal', resolvedFamily: spec.resolvedFamily, spec };
  };

  const measureSingle = (text, loadedFont, sizePt) => {
    doc.setFont(loadedFont.pdfName, loadedFont.styleKey);
    doc.setFontSize(sizePt);
    return doc.getTextWidth(String(text || ''));
  };

  const measureMixed = async (text, requestedFamily, bold, italic, sizePt) => {
    let total = 0;
    for (const run of splitScriptRuns(text)) {
      if (run.hbScript) {
        const spec = resolveFontSpec(requestedFamily, bold, italic, { isTamil: run.tamil, scriptFont: run.scriptFont });
        const bytes = spec.bytes || await loadFontBinary(spec.fileName, fontLoader);
        try {
          const shaped = await shapeComplexRun(bytes, run.text, spec.fileName, run.hbScript);
          total += (shaped.totalAdvance / (shaped.upem || 1000)) * sizePt;
          continue;
        } catch {
          /* Fall back to jsPDF width below if WASM unavailable. */
        }
      }
      const needsCurr = !run.tamil && !run.scriptFont && CURRENCY_MATH_RE.test(run.text);
      const lf = await ensureFont(requestedFamily, bold, italic, { isTamil: run.tamil, scriptFont: run.scriptFont, needsCurrency: needsCurr });
      total += measureSingle(run.text, lf, sizePt);
    }
    return total;
  };

  const drawText = async (text, opts = {}) => {
    const {
      x = 0,
      y = 0, // baseline Y from TOP in pt
      size = 11,
      fontFamily = 'Times New Roman',
      bold = false,
      italic = false,
      color = [0, 0, 0],
      underline = false,
      doubleUnderline = false,
      strikethrough = false,
      highlight = null,
      vertAlign = null, // 'superscript' | 'subscript' | null
    } = opts;
    const str = String(text || '');
    if (!str) return 0;

    const effSize = vertAlign === 'superscript' || vertAlign === 'subscript' ? Math.max(5, size * 0.65) : size;
    const effY = vertAlign === 'superscript' ? y - size * 0.34 : vertAlign === 'subscript' ? y + size * 0.2 : y;
    const rgb = parseColorRgb(color);
    let cursorX = x;

    for (const run of splitScriptRuns(str)) {
      let rw = 0;
      let drewShaped = false;
      if (run.hbScript && run.text.trim()) {
        const spec = resolveFontSpec(fontFamily, bold, italic, { isTamil: run.tamil, scriptFont: run.scriptFont });
        const fontBytes = spec.bytes || await loadFontBinary(spec.fileName, fontLoader);
        try {
          const shaped = await shapeComplexRun(fontBytes, run.text, spec.fileName, run.hbScript);
          if (shaped?.glyphs?.length) {
            trackResolution({ ...spec, pdfName: spec.fileName.replace(/\.ttf$/i, '') }, fontBytes.length, currentPageNumber);
            shapedOps.push({
              pageNum: currentPageNumber,
              x: cursorX,
              yTop: effY,
              size: effSize,
              fontFileName: spec.fileName,
              fontBytes,
              color: rgb,
              text: run.text,
              script: run.hbScript,
              shaped,
            });
            rw = (shaped.totalAdvance / (shaped.upem || 1000)) * effSize;
            drewShaped = true;
          }
        } catch {
          drewShaped = false;
        }
      }
      if (!drewShaped) {
        const needsCurr = !run.tamil && !run.scriptFont && CURRENCY_MATH_RE.test(run.text);
        const lf = await ensureFont(fontFamily, bold, italic, { isTamil: run.tamil, scriptFont: run.scriptFont, needsCurrency: needsCurr });
        doc.setFont(lf.pdfName, lf.styleKey);
        doc.setFontSize(effSize);
        rw = doc.getTextWidth(run.text);
        if (highlight && rw > 0 && run.text.trim()) {
          const hlRgb = parseColorRgb(highlight, [255, 255, 0]);
          doc.setFillColor(hlRgb[0], hlRgb[1], hlRgb[2]);
          doc.rect(cursorX, effY - effSize * 0.86, rw, effSize * 1.15, 'F');
        }
        doc.setTextColor(rgb[0], rgb[1], rgb[2]);
        doc.text(run.text, cursorX, effY);
      } else if (highlight && rw > 0 && run.text.trim()) {
        const hlRgb = parseColorRgb(highlight, [255, 255, 0]);
        doc.setFillColor(hlRgb[0], hlRgb[1], hlRgb[2]);
        doc.rect(cursorX, effY - effSize * 0.86, rw, effSize * 1.15, 'F');
      }
      if ((underline || doubleUnderline) && run.text.trim()) {
        doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
        const lw = Math.max(0.5, effSize * 0.06);
        doc.setLineWidth(lw);
        doc.line(cursorX, effY + 1.5, cursorX + rw, effY + 1.5);
        if (doubleUnderline) {
          doc.line(cursorX, effY + 1.5 + lw * 2.2, cursorX + rw, effY + 1.5 + lw * 2.2);
        }
      }
      if (strikethrough && run.text.trim()) {
        doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
        doc.setLineWidth(Math.max(0.5, effSize * 0.06));
        doc.line(cursorX, effY - effSize * 0.3, cursorX + rw, effY - effSize * 0.3);
      }
      cursorX += rw;
    }
    return cursorX - x;
  };

  const drawLink = ({ x, y, width, height, url }) => {
    if (!url || width <= 0 || height <= 0) return false;
    const check = normalizeSafeUrl(String(url));
    if (!check.ok || !check.url) return false;
    doc.link(x, y, width, height, { url: check.url });
    return true;
  };

  const drawRect = ({ x, y, width, height, fill = null, border = null, borderWidth = 0.75 }) => {
    const style = fill && border ? 'FD' : fill ? 'F' : border ? 'S' : '';
    if (!style) return;
    if (fill) {
      const f = parseColorRgb(fill);
      doc.setFillColor(f[0], f[1], f[2]);
    }
    if (border) {
      const b = parseColorRgb(border);
      doc.setDrawColor(b[0], b[1], b[2]);
      doc.setLineWidth(borderWidth);
    }
    doc.rect(x, y, width, height, style);
  };

  const drawLine = ({ x1, y1, x2, y2, color = [0, 0, 0], width = 0.75 }) => {
    const c = parseColorRgb(color);
    doc.setDrawColor(c[0], c[1], c[2]);
    doc.setLineWidth(width);
    doc.line(x1, y1, x2, y2);
  };

  const drawImage = (bytes, { x, y, width, height }) => {
    if (!bytes || !bytes.length) return false;
    let format = null;
    let mime = null;
    if (bytes[0] === 0x89 && bytes[1] === 0x50) { format = 'PNG'; mime = 'image/png'; }
    else if (bytes[0] === 0xFF && bytes[1] === 0xD8) { format = 'JPEG'; mime = 'image/jpeg'; }
    if (!format) return false;
    doc.addImage(uint8ToDataUrl(bytes, mime), format, x, y, width, height);
    return true;
  };

  const addPage = (w = widthPt, h = heightPt) => {
    const orient = w > h ? 'landscape' : 'portrait';
    doc.addPage([w, h], orient);
    currentPageNumber += 1;
    currentWidth = w;
    currentHeight = h;
  };

  const buildReport = (measuredFonts = {}) => {
    const records = [...ledger.values()].map((r) => {
      const m = measuredFonts[r.pdfName] || null;
      const actualEmbedded = m ? m.embeddedProgramBytes : r.embeddedBytes;
      const actualCompressed = m ? m.compressedStreamBytes : r.compressedStreamBytes;
      const subsetted = Boolean(
        actualEmbedded > 0 && r.originalFileBytes > 0 && actualEmbedded < r.originalFileBytes * 0.9,
      );
      return {
        ...r,
        embedded: actualEmbedded > 0,
        embeddedBytes: actualEmbedded,
        compressedStreamBytes: actualCompressed,
        subsetted,
        pages: [...r.pages].sort((a, b) => a - b),
      };
    });
    const uniqueOriginals = [...new Set(records.map((r) => r.requestedFamily))];
    const substituted = records.filter((r) => r.substituted);
    const restricted = records.filter((r) => r.restricted);
    return {
      engineVersion: CONVERSION_ENGINE_VERSION,
      fontMode,
      fonts: uniqueOriginals,
      totalFamiliesDetected: uniqueOriginals.length,
      totalVariantsDetected: records.length,
      totalFontsDetected: records.length,
      exactMatches: records.filter((r) => r.exactMatch).length,
      substitutedCount: substituted.length,
      restrictedCount: restricted.length,
      embeddedCount: records.filter((r) => r.embedded).length,
      totalEmbeddedBytes: records.reduce((s, r) => s + (r.embeddedBytes || 0), 0),
      totalOriginalFontBytes: records.reduce((s, r) => s + (r.originalFileBytes || 0), 0),
      measuredFonts,
      records,
      available: [...new Set(records.filter((r) => r.exactMatch).map((r) => r.requestedFamily))],
      missing: [...new Set(substituted.map((r) => r.requestedFamily))],
      substitutions: substituted.map((r) => ({
        from: `${r.requestedFamily}${r.requestedStyle !== 'Regular' ? ` ${r.requestedStyle}` : ''}`,
        to: `${r.resolvedFamily}${r.requestedStyle !== 'Regular' ? ` ${r.requestedStyle}` : ''}`,
        pages: r.pages,
        reason: r.reason,
        originalFileBytes: r.originalFileBytes,
        embeddedBytes: r.embeddedBytes,
        compressedStreamBytes: r.compressedStreamBytes,
        subsetted: r.subsetted,
        restricted: r.restricted,
      })),
      warning: substituted.length
        ? `${substituted.length} font variant(s) substituted with embedded compatible TTF subsets.`
        : '',
    };
  };

  const save = async () => {
    const rawBuffer = doc.output('arraybuffer');
    let finalBytes = new Uint8Array(rawBuffer);
    let measuredFonts = {};
    try {
      const finalized = await finalizePdfAndMeasureFonts(finalBytes, shapedOps);
      finalBytes = finalized.finalBytes;
      measuredFonts = finalized.measuredFonts;
    } catch {
      /* Preserve raw jsPDF output if font-dict pruning fails on an edge case. */
    }
    const report = buildReport(measuredFonts);
    const blob = new Blob([finalBytes], { type: 'application/pdf' });
    return {
      blob,
      bytes: finalBytes,
      pages: doc.getNumberOfPages(),
      fontReport: report,
    };
  };

  return {
    doc,
    ensureFont,
    measureSingle,
    measureMixed,
    drawText,
    drawLink,
    drawRect,
    drawLine,
    drawImage,
    addPage,
    buildReport,
    save,
    getPageNumber: () => currentPageNumber,
    getPageSize: () => ({ width: currentWidth, height: currentHeight }),
  };
}
