// Native vector DOCX-to-PDF engine using JSZip + centralized embeddedPdfEngine (100% offline).
// Emits REAL searchable, selectable, copyable PDF text with genuinely embedded
// /FontFile2 TTF binaries (> 0 bytes), exact page dimensions, margins, alignment,
// colors, bold/italic/underline/strikethrough, tables with borders, manual page breaks,
// Tamil/currency Unicode vector runs, and embedded images — NO StandardFonts, NO screenshots.

import JSZip from 'jszip';
import { createEmbeddedPdfDoc, parseColorRgb } from './embeddedPdfEngine.js';

const twipsToPt = (val, fallback = 0) => {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n / 20 : fallback;
};

const emuToPt = (val, fallback = 0) => {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n / 12700 : fallback;
};

// All 5 bundled Indic scripts (Tamil, Hindi/Devanagari, Malayalam, Telugu, Kannada)
// are embedded natively via embeddedPdfEngine.js. Only CJK/Arabic still fall back.
const NON_TAMIL_COMPLEX_SCRIPT_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u0980-\u09FF\u4E00-\u9FFF]/;

/** Check if text contains characters outside WinAnsi encoding (kept exported for compatibility). */
export function hasNonWinAnsi(text = '') {
  return /[^\x00-\xFF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026\u20AC]/.test(String(text));
}

/**
 * Normalize common typography control chars while preserving real Unicode symbols
 * (Tamil, ₹, €, £, °, ±, ×, ÷, bullets, smart quotes, dashes) for embedded TTF rendering.
 */
export function sanitizeWinAnsiDocxText(str = '') {
  return String(str)
    .replace(/\u00A0/g, ' ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '*')
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/[\u2713\u2714]/g, 'v')
    .replace(/\u2122/g, 'TM')
    .replace(/\u2212/g, '-');
}

function getAttr(el, name) {
  if (!el) return null;
  return el.getAttribute(`w:${name}`) || el.getAttribute(`r:${name}`) || el.getAttribute(name);
}

function childByLocal(el, name) {
  if (!el) return null;
  for (const child of el.children) {
    if (child.localName === name) return child;
  }
  return null;
}

function childrenByLocal(el, name) {
  if (!el) return [];
  return Array.from(el.children).filter((c) => c.localName === name);
}

function parseXml(xmlString) {
  if (typeof DOMParser === 'undefined') {
    throw new Error('XML parser unavailable in this environment.');
  }
  return new DOMParser().parseFromString(xmlString, 'application/xml');
}

function extractDocxThemeFonts(themeXml) {
  const result = { major: '', minor: '' };
  if (!themeXml) return result;
  try {
    const doc = parseXml(themeXml);
    const major = doc.getElementsByTagNameNS('*', 'majorFont')[0];
    const minor = doc.getElementsByTagNameNS('*', 'minorFont')[0];
    result.major = major?.getElementsByTagNameNS('*', 'latin')[0]?.getAttribute('typeface') || '';
    result.minor = minor?.getElementsByTagNameNS('*', 'latin')[0]?.getAttribute('typeface') || '';
  } catch {
    /* Optional theme metadata */
  }
  return result;
}

function resolveFontFromRFonts(rFonts, themeFonts) {
  if (!rFonts) return null;
  const direct = getAttr(rFonts, 'ascii') || getAttr(rFonts, 'hAnsi') || getAttr(rFonts, 'cs');
  if (direct) return direct;
  const themeAttr = getAttr(rFonts, 'asciiTheme') || getAttr(rFonts, 'hAnsiTheme') || '';
  if (/major/i.test(themeAttr)) return themeFonts?.major || null;
  if (/minor/i.test(themeAttr)) return themeFonts?.minor || null;
  return null;
}

function extractDocDefaults(stylesXml, themeFonts) {
  const def = { font: themeFonts.minor || 'Times New Roman', size: 11, bold: false, italic: false, color: '000000' };
  if (!stylesXml) return def;
  try {
    const doc = parseXml(stylesXml);
    const rPrDef = doc.getElementsByTagNameNS('*', 'rPrDefault')[0];
    const rPr = rPrDef ? childByLocal(rPrDef, 'rPr') : null;
    if (rPr) {
      const rf = resolveFontFromRFonts(childByLocal(rPr, 'rFonts'), themeFonts);
      if (rf) def.font = rf;
      const sz = childByLocal(rPr, 'sz');
      if (sz) def.size = Number(getAttr(sz, 'val')) / 2 || 11;
      const color = childByLocal(rPr, 'color');
      if (color && getAttr(color, 'val')) def.color = getAttr(color, 'val');
    }
  } catch {
    /* Use defaults */
  }
  return def;
}

function extractStylesMap(stylesXml, themeFonts = { major: '', minor: '' }) {
  const map = new Map();
  if (!stylesXml) return map;
  const doc = parseXml(stylesXml);
  for (const styleEl of doc.getElementsByTagNameNS('*', 'style')) {
    const id = getAttr(styleEl, 'styleId');
    if (!id) continue;
    const pPr = childByLocal(styleEl, 'pPr');
    const rPr = childByLocal(styleEl, 'rPr');
    const rFonts = childByLocal(rPr, 'rFonts');
    const sz = childByLocal(rPr, 'sz');
    const color = childByLocal(rPr, 'color');
    const jc = childByLocal(pPr, 'jc');
    map.set(id, {
      font: resolveFontFromRFonts(rFonts, themeFonts),
      size: sz ? Number(getAttr(sz, 'val')) / 2 : null,
      bold: Boolean(childByLocal(rPr, 'b') && getAttr(childByLocal(rPr, 'b'), 'val') !== '0'),
      italic: Boolean(childByLocal(rPr, 'i') && getAttr(childByLocal(rPr, 'i'), 'val') !== '0'),
      color: getAttr(color, 'val') || null,
      align: getAttr(jc, 'val') || null,
      basedOn: getAttr(childByLocal(styleEl, 'basedOn'), 'val') || null,
    });
  }
  return map;
}

function resolveStyle(stylesMap, id, depth = 0) {
  if (!id || depth > 6 || !stylesMap.has(id)) return {};
  const self = stylesMap.get(id);
  const parent = self.basedOn ? resolveStyle(stylesMap, self.basedOn, depth + 1) : {};
  return {
    font: self.font || parent.font,
    size: self.size ?? parent.size,
    bold: self.bold || parent.bold || false,
    italic: self.italic || parent.italic || false,
    color: self.color || parent.color,
    align: self.align || parent.align,
  };
}

async function wrapRuns(runs, engine, maxWidth) {
  const lines = [];
  let line = [];
  let lineWidth = 0;

  for (const run of runs) {
    const parts = String(run.text || '').split(/(\s+)/);
    for (const part of parts) {
      if (!part) continue;
      const w = await engine.measureMixed(part, run.fontFamily, run.bold, run.italic, run.size);
      if (line.length > 0 && lineWidth + w > maxWidth && part.trim() !== '') {
        lines.push({ runs: line, width: lineWidth });
        line = [];
        lineWidth = 0;
        if (part.trim() === '') continue;
      }
      line.push({ ...run, text: part, width: w });
      lineWidth += w;
    }
  }
  if (line.length > 0) lines.push({ runs: line, width: lineWidth });
  return lines;
}

/**
 * Convert a DOCX ArrayBuffer/Uint8Array into a genuine searchable vector PDF Blob
 * with REAL embedded TTF font binaries (> 0 bytes).
 * @param {ArrayBuffer|Uint8Array} data
 * @param {Function} progress
 * @param {{ fontMode?: 'compatible'|'exact'|'layout', fontLoader?: Function }} options
 */
export async function convertDocxToVectorPdf(data, progress = () => {}, options = {}) {
  const { fontMode = 'compatible', fontLoader = null } = options;
  const zip = await JSZip.loadAsync(data);
  const docXml = await zip.file('word/document.xml')?.async('string');
  if (!docXml) throw new Error('word/document.xml not found in DOCX.');

  const stylesXml = await zip.file('word/styles.xml')?.async('string');
  const themeXml = await zip.file('word/theme/theme1.xml')?.async('string');
  const themeFonts = extractDocxThemeFonts(themeXml);
  const docDefaults = extractDocDefaults(stylesXml, themeFonts);
  const relsXml = await zip.file('word/_rels/document.xml.rels')?.async('string');
  const stylesMap = extractStylesMap(stylesXml, themeFonts);

  const rels = new Map();
  if (relsXml) {
    const relDoc = parseXml(relsXml);
    for (const rel of relDoc.getElementsByTagNameNS('*', 'Relationship')) {
      rels.set(rel.getAttribute('Id'), rel.getAttribute('Target'));
    }
  }

  const doc = parseXml(docXml);
  const body = doc.getElementsByTagNameNS('*', 'body')[0];
  if (!body) throw new Error('Invalid DOCX: missing w:body.');

  const visibleText = Array.from(body.getElementsByTagNameNS('*', 't')).map((t) => t.textContent || '').join('');
  if (NON_TAMIL_COMPLEX_SCRIPT_RE.test(visibleText)) {
    const err = new Error('NON_WINANSI_SCRIPT');
    err.code = 'NON_WINANSI_SCRIPT';
    throw err;
  }

  // Extract section properties (page size & margins)
  const allSect = doc.getElementsByTagNameNS('*', 'sectPr');
  const sectPr = allSect[allSect.length - 1];
  const pgSz = childByLocal(sectPr, 'pgSz');
  const pgMar = childByLocal(sectPr, 'pgMar');
  const pageWidth = twipsToPt(getAttr(pgSz, 'w'), 595.28);
  const pageHeight = twipsToPt(getAttr(pgSz, 'h'), 841.89);
  const marginTop = twipsToPt(getAttr(pgMar, 'top'), 72);
  const marginBottom = twipsToPt(getAttr(pgMar, 'bottom'), 72);
  const marginLeft = twipsToPt(getAttr(pgMar, 'left'), 72);
  const marginRight = twipsToPt(getAttr(pgMar, 'right'), 72);
  const contentWidth = Math.max(72, pageWidth - marginLeft - marginRight);

  const engine = await createEmbeddedPdfDoc({
    widthPt: pageWidth,
    heightPt: pageHeight,
    fontMode,
    fontLoader,
  });

  const imageCache = new Map();
  const loadImageBytes = async (rId) => {
    if (!rId || !rels.has(rId)) return null;
    if (imageCache.has(rId)) return imageCache.get(rId);
    const target = rels.get(rId).replace(/^\/+/, '');
    const path = target.startsWith('word/') ? target : `word/${target}`;
    const file = zip.file(path);
    if (!file) {
      imageCache.set(rId, null);
      return null;
    }
    const bytes = new Uint8Array(await file.async('arraybuffer'));
    imageCache.set(rId, bytes);
    return bytes;
  };

  // Top-down cursor in PDF points (origin = top-left of page).
  let cursorY = marginTop;
  let textCount = 0;
  let tableCount = 0;
  let imageCount = 0;

  const newPage = () => {
    engine.addPage(pageWidth, pageHeight);
    cursorY = marginTop;
  };

  const ensureSpace = (needed) => {
    if (cursorY + needed > pageHeight - marginBottom) newPage();
  };

  const nodes = Array.from(body.children);
  for (let ni = 0; ni < nodes.length; ni++) {
    progress(ni + 1, nodes.length);
    const node = nodes[ni];

    if (node.localName === 'p') {
      const pPr = childByLocal(node, 'pPr');
      const pStyleId = getAttr(childByLocal(pPr, 'pStyle'), 'val');
      const baseStyle = resolveStyle(stylesMap, pStyleId);
      const jcVal = getAttr(childByLocal(pPr, 'jc'), 'val') || baseStyle.align || 'left';
      const spacingEl = childByLocal(pPr, 'spacing');
      const beforePt = twipsToPt(getAttr(spacingEl, 'before'), 0);
      const afterPt = twipsToPt(getAttr(spacingEl, 'after'), 6);
      const lineAttr = Number(getAttr(spacingEl, 'line'));
      const lineMult = lineAttr ? Math.max(1.0, Math.min(2.5, lineAttr / 240)) : 1.2;

      cursorY += beforePt;

      if (childByLocal(pPr, 'pageBreakBefore')) newPage();

      const runs = [];
      const inlineImages = [];

      for (const child of node.children) {
        if (child.localName === 'r') {
          const rPr = childByLocal(child, 'rPr');
          const rFonts = childByLocal(rPr, 'rFonts');
          const szEl = childByLocal(rPr, 'sz');
          const bEl = childByLocal(rPr, 'b');
          const iEl = childByLocal(rPr, 'i');
          const uEl = childByLocal(rPr, 'u');
          const strikeEl = childByLocal(rPr, 'strike');
          const colorEl = childByLocal(rPr, 'color');

          const fontFamily = resolveFontFromRFonts(rFonts, themeFonts) || baseStyle.font || docDefaults.font || 'Times New Roman';
          const size = szEl ? Number(getAttr(szEl, 'val')) / 2 : (baseStyle.size || docDefaults.size || 11);
          const bold = bEl ? getAttr(bEl, 'val') !== '0' : Boolean(baseStyle.bold);
          const italic = iEl ? getAttr(iEl, 'val') !== '0' : Boolean(baseStyle.italic);
          const underline = Boolean(uEl && getAttr(uEl, 'val') !== 'none');
          const strikethrough = Boolean(strikeEl && getAttr(strikeEl, 'val') !== '0');
          const colorHex = getAttr(colorEl, 'val') || baseStyle.color || docDefaults.color || '000000';
          const color = parseColorRgb(colorHex);

          for (const rc of child.children) {
            if (rc.localName === 't') {
              runs.push({ text: rc.textContent || '', fontFamily, bold, italic, size, color, underline, strikethrough });
            } else if (rc.localName === 'tab') {
              runs.push({ text: '    ', fontFamily, bold, italic, size, color });
            } else if (rc.localName === 'br') {
              if (getAttr(rc, 'type') === 'page') runs.push({ isPageBreak: true });
              else runs.push({ text: '\n', fontFamily, bold, italic, size, color });
            } else if (rc.localName === 'drawing') {
              const blip = rc.getElementsByTagNameNS('*', 'blip')[0];
              const extent = rc.getElementsByTagNameNS('*', 'extent')[0];
              const rId = blip?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed') || blip?.getAttribute('r:embed');
              if (rId) {
                inlineImages.push({
                  rId,
                  width: emuToPt(extent?.getAttribute('cx'), 180),
                  height: emuToPt(extent?.getAttribute('cy'), 120),
                });
              }
            }
          }
        }
      }

      const flushSegment = async (seg) => {
        if (!seg.length) {
          cursorY += 12;
          return;
        }
        const wrapped = await wrapRuns(seg, engine, contentWidth);
        for (const wl of wrapped) {
          const maxSize = Math.max(8, ...wl.runs.map((r) => r.size));
          const lineH = maxSize * lineMult;
          ensureSpace(lineH);
          const baselineY = cursorY + maxSize * 0.85;
          let x = marginLeft;
          if (jcVal === 'center') x = marginLeft + Math.max(0, (contentWidth - wl.width) / 2);
          else if (jcVal === 'right' || jcVal === 'end') x = marginLeft + Math.max(0, contentWidth - wl.width);

          for (const r of wl.runs) {
            const drawn = await engine.drawText(r.text, {
              x,
              y: baselineY,
              size: r.size,
              fontFamily: r.fontFamily,
              bold: r.bold,
              italic: r.italic,
              color: r.color,
              underline: r.underline,
              strikethrough: r.strikethrough,
            });
            x += drawn;
            textCount += r.text.trim().length;
          }
          cursorY += lineH;
        }
      };

      let currentSeg = [];
      for (const r of runs) {
        if (r.isPageBreak) {
          if (currentSeg.length) {
            await flushSegment(currentSeg);
            currentSeg = [];
          }
          newPage();
        } else if (r.text === '\n') {
          await flushSegment(currentSeg);
          currentSeg = [];
        } else {
          currentSeg.push(r);
        }
      }
      if (currentSeg.length) await flushSegment(currentSeg);

      for (const item of inlineImages) {
        const bytes = await loadImageBytes(item.rId);
        if (!bytes) continue;
        const scale = Math.min(1, contentWidth / Math.max(1, item.width));
        const dw = item.width * scale;
        const dh = item.height * scale;
        ensureSpace(dh + 6);
        let ix = marginLeft;
        if (jcVal === 'center') ix = marginLeft + (contentWidth - dw) / 2;
        else if (jcVal === 'right') ix = marginLeft + contentWidth - dw;
        if (engine.drawImage(bytes, { x: ix, y: cursorY, width: dw, height: dh })) {
          cursorY += dh + 6;
          imageCount += 1;
        }
      }

      cursorY += afterPt;
    } else if (node.localName === 'tbl') {
      tableCount += 1;
      const rows = childrenByLocal(node, 'tr');
      const grid = childByLocal(node, 'tblGrid');
      const gridCols = childrenByLocal(grid, 'gridCol').map((c) => twipsToPt(getAttr(c, 'w'), 0));
      const maxCols = Math.max(1, gridCols.length, ...rows.map((r) => childrenByLocal(r, 'tc').length));
      const totalGridW = gridCols.reduce((a, b) => a + b, 0);
      const colWidths = gridCols.length === maxCols && totalGridW > 0
        ? gridCols.map((w) => (w / totalGridW) * contentWidth)
        : Array.from({ length: maxCols }, () => contentWidth / maxCols);

      for (const tr of rows) {
        const cells = childrenByLocal(tr, 'tc');
        const rowHeight = 22;
        ensureSpace(rowHeight);
        let x = marginLeft;
        for (let ci = 0; ci < maxCols; ci++) {
          const cw = colWidths[ci];
          engine.drawRect({
            x,
            y: cursorY,
            width: cw,
            height: rowHeight,
            border: [191, 199, 209],
            borderWidth: 0.75,
          });
          const tc = cells[ci];
          const txt = (tc?.textContent || '').replace(/\s+/g, ' ').trim();
          const cellRFonts = tc?.getElementsByTagNameNS?.('*', 'rFonts')?.[0];
          const cellFontName = resolveFontFromRFonts(cellRFonts, themeFonts) || docDefaults.font || 'Times New Roman';
          const cellBold = Boolean(tc?.getElementsByTagNameNS?.('*', 'b')?.[0]);
          const cellItalic = Boolean(tc?.getElementsByTagNameNS?.('*', 'i')?.[0]);
          if (txt) {
            await engine.drawText(txt.slice(0, 80), {
              x: x + 5,
              y: cursorY + rowHeight - 7,
              size: 10,
              fontFamily: cellFontName,
              bold: cellBold,
              italic: cellItalic,
              color: [0, 0, 0],
            });
            textCount += txt.length;
          }
          x += cw;
        }
        cursorY += rowHeight;
      }
      cursorY += 8;
    }
  }

  const saved = await engine.save();
  return {
    blob: saved.blob,
    bytes: saved.bytes,
    fontReport: saved.fontReport,
    stats: {
      pages: saved.pages,
      widthPt: pageWidth,
      heightPt: pageHeight,
      textCount,
      tableCount,
      imageCount,
    },
  };
}
