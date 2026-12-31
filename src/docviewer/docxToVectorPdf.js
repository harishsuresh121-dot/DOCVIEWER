// Native vector DOCX-to-PDF engine using JSZip + centralized embeddedPdfEngine (100% offline).
// Emits REAL searchable, selectable, copyable PDF text with genuinely embedded
// /FontFile2 TTF binaries (> 0 bytes), exact page dimensions, section breaks, margins,
// indentation, justified/left/center/right alignment, line spacing rules, headers & footers,
// colors, bold/italic/underline/double-underline/strikethrough/highlight/super/subscript,
// clickable PDF /Link annotations, wrapped shaded merged tables, manual page breaks,
// Tamil/Indic/currency Unicode vector runs, and embedded images — NO StandardFonts, NO screenshots.

import JSZip from 'jszip';
import { createEmbeddedPdfDoc, parseColorRgb } from './embeddedPdfEngine.js';
import { safeParseXml } from './xmlSanitize.js';
import { normalizeSafeUrl } from './hyperlinks.js';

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

const HIGHLIGHT_MAP = {
  yellow: [255, 255, 0],
  green: [0, 255, 0],
  cyan: [0, 255, 255],
  magenta: [255, 0, 255],
  blue: [0, 120, 255],
  red: [255, 80, 80],
  darkBlue: [0, 0, 139],
  darkCyan: [0, 139, 139],
  darkGreen: [0, 100, 0],
  darkMagenta: [139, 0, 139],
  darkRed: [139, 0, 0],
  darkYellow: [184, 134, 11],
  darkGray: [169, 169, 169],
  lightGray: [211, 211, 211],
  black: [0, 0, 0],
};

// All 5 bundled Indic scripts (Tamil, Hindi/Devanagari, Malayalam, Telugu, Kannada)
// are embedded natively via embeddedPdfEngine.js. Only CJK/Arabic still fall back.
const NON_TAMIL_COMPLEX_SCRIPT_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u0980-\u09FF\u4E00-\u9FFF]/;

export function hasNonWinAnsi(text = '') {
  return /[^\x00-\xFF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026\u20AC]/.test(String(text));
}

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

function isToggleOn(el) {
  if (!el) return false;
  const v = String(getAttr(el, 'val') ?? '').toLowerCase();
  return v !== '0' && v !== 'false' && v !== 'none' && v !== 'off';
}

function parseXml(xmlString) {
  return safeParseXml(xmlString);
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
      const cv = getAttr(color, 'val');
      if (cv && cv !== 'auto') def.color = cv;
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
    const cv = getAttr(color, 'val');
    map.set(id, {
      font: resolveFontFromRFonts(rFonts, themeFonts),
      size: sz ? Number(getAttr(sz, 'val')) / 2 : null,
      bold: isToggleOn(childByLocal(rPr, 'b')),
      italic: isToggleOn(childByLocal(rPr, 'i')),
      color: cv && cv !== 'auto' ? cv : null,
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

function readSectMetrics(sectPr) {
  const pgSz = childByLocal(sectPr, 'pgSz');
  const pgMar = childByLocal(sectPr, 'pgMar');
  let width = twipsToPt(getAttr(pgSz, 'w'), 595.28);
  let height = twipsToPt(getAttr(pgSz, 'h'), 841.89);
  const orient = getAttr(pgSz, 'orient');
  if (orient === 'landscape' && height > width) [width, height] = [height, width];
  else if (orient === 'portrait' && width > height) [width, height] = [height, width];
  return {
    pageWidth: width,
    pageHeight: height,
    marginTop: twipsToPt(getAttr(pgMar, 'top'), 72),
    marginBottom: twipsToPt(getAttr(pgMar, 'bottom'), 72),
    marginLeft: twipsToPt(getAttr(pgMar, 'left'), 72),
    marginRight: twipsToPt(getAttr(pgMar, 'right'), 72),
    headerDist: twipsToPt(getAttr(pgMar, 'header'), 36),
    footerDist: twipsToPt(getAttr(pgMar, 'footer'), 36),
  };
}

async function wrapRuns(runs, engine, firstLineMaxW, otherLineMaxW = firstLineMaxW) {
  const lines = [];
  let line = [];
  let lineWidth = 0;

  const currentMax = () => (lines.length === 0 ? firstLineMaxW : otherLineMaxW);

  for (const run of runs) {
    const parts = String(run.text || '').split(/(\s+)/);
    for (const part of parts) {
      if (!part) continue;
      const w = await engine.measureMixed(part, run.fontFamily, run.bold, run.italic, run.vertAlign ? run.size * 0.65 : run.size);
      const maxW = Math.max(24, currentMax());
      if (line.length > 0 && lineWidth + w > maxW && part.trim() !== '') {
        // Trim trailing whitespace on wrapped line for crisp right/center/justify alignment.
        while (line.length > 0 && !line[line.length - 1].text.trim()) {
          lineWidth -= line.pop().width;
        }
        lines.push({ runs: line, width: Math.max(0, lineWidth) });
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

async function readPartText(zip, rels, rId) {
  if (!rId || !rels.has(rId)) return '';
  const target = rels.get(rId).target?.replace(/^\/+/, '');
  if (!target) return '';
  const path = target.startsWith('word/') ? target : `word/${target}`;
  const xml = await zip.file(path)?.async('string');
  if (!xml) return '';
  const doc = parseXml(xml);
  return Array.from(doc.getElementsByTagNameNS('*', 't')).map((t) => t.textContent || '').join('').replace(/\s+/g, ' ').trim();
}

function validHexFill(val) {
  if (!val) return null;
  const s = String(val).replace(/^#/, '').trim();
  if (/^(auto|none)$/i.test(s)) return null;
  return /^[0-9a-f]{6}$/i.test(s) ? parseColorRgb(s) : null;
}

/**
 * Convert a DOCX ArrayBuffer/Uint8Array into a genuine searchable vector PDF Blob
 * with REAL embedded TTF font binaries (> 0 bytes).
 */
export async function convertDocxToVectorPdf(data, progress = () => {}, options = {}) {
  const { fontMode = 'compatible', fontLoader = null, preloadedZip = null } = options;
  const zip = preloadedZip || await JSZip.loadAsync(data);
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
      rels.set(rel.getAttribute('Id'), {
        target: rel.getAttribute('Target') || '',
        targetMode: rel.getAttribute('TargetMode') || '',
        type: rel.getAttribute('Type') || '',
      });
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

  // Gather ALL sections in XML document order!
  // In OOXML, a section's w:sectPr sits at the END of that section:
  //   Section 1 -> allSect[0] (first paragraph sectPr or body sectPr)
  //   Section 2 -> allSect[1]
  //   ...
  const allSect = Array.from(doc.getElementsByTagNameNS('*', 'sectPr'));
  let sectIdx = 0;
  let curSect = readSectMetrics(allSect[0]);

  const loadSectHeaderFooter = async (sectEl) => {
    const hRefs = sectEl ? childrenByLocal(sectEl, 'headerReference') : [];
    const fRefs = sectEl ? childrenByLocal(sectEl, 'footerReference') : [];
    const hRef = hRefs.find((r) => getAttr(r, 'type') === 'default') || hRefs[0];
    const fRef = fRefs.find((r) => getAttr(r, 'type') === 'default') || fRefs[0];
    return {
      header: hRef ? await readPartText(zip, rels, getAttr(hRef, 'id')) : '',
      footer: fRef ? await readPartText(zip, rels, getAttr(fRef, 'id')) : '',
    };
  };
  let curHF = await loadSectHeaderFooter(allSect[0]);

  const engine = await createEmbeddedPdfDoc({
    widthPt: curSect.pageWidth,
    heightPt: curSect.pageHeight,
    fontMode,
    fontLoader,
  });

  const drawHeaderFooter = async () => {
    const cw = Math.max(72, curSect.pageWidth - curSect.marginLeft - curSect.marginRight);
    if (curHF.header) {
      await engine.drawText(curHF.header, {
        x: curSect.marginLeft,
        y: Math.max(18, curSect.headerDist),
        size: 9,
        fontFamily: docDefaults.font || 'Times New Roman',
        color: [100, 106, 116],
      });
    }
    if (curHF.footer) {
      const fw = await engine.measureMixed(curHF.footer, docDefaults.font || 'Times New Roman', false, false, 9);
      await engine.drawText(curHF.footer, {
        x: curSect.marginLeft + Math.max(0, (cw - fw) / 2),
        y: Math.min(curSect.pageHeight - 14, curSect.pageHeight - curSect.footerDist),
        size: 9,
        fontFamily: docDefaults.font || 'Times New Roman',
        color: [100, 106, 116],
      });
    }
  };

  await drawHeaderFooter();

  const imageCache = new Map();
  const loadImageBytes = async (rId) => {
    if (!rId || !rels.has(rId)) return null;
    if (imageCache.has(rId)) return imageCache.get(rId);
    const target = rels.get(rId).target.replace(/^\/+/, '');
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

  let cursorY = curSect.marginTop;
  let textCount = 0;
  let tableCount = 0;
  let imageCount = 0;
  let hyperlinkCount = 0;

  const contentWidth = () => Math.max(72, curSect.pageWidth - curSect.marginLeft - curSect.marginRight);

  const newPage = async (nextSect = null) => {
    if (nextSect) curSect = nextSect;
    engine.addPage(curSect.pageWidth, curSect.pageHeight);
    cursorY = curSect.marginTop;
    await drawHeaderFooter();
  };

  const ensureSpace = async (needed) => {
    if (cursorY + needed > curSect.pageHeight - curSect.marginBottom) {
      await newPage();
    }
  };

  const collectRunElements = (rEl, baseStyle, linkUrl, runs, inlineImages) => {
    const rPr = childByLocal(rEl, 'rPr');
    const rFonts = childByLocal(rPr, 'rFonts');
    const szEl = childByLocal(rPr, 'sz');
    const bEl = childByLocal(rPr, 'b');
    const iEl = childByLocal(rPr, 'i');
    const uEl = childByLocal(rPr, 'u');
    const strikeEl = childByLocal(rPr, 'strike');
    const colorEl = childByLocal(rPr, 'color');
    const hlEl = childByLocal(rPr, 'highlight');
    const vaEl = childByLocal(rPr, 'vertAlign');

    const fontFamily = resolveFontFromRFonts(rFonts, themeFonts) || baseStyle.font || docDefaults.font || 'Times New Roman';
    const size = szEl ? Number(getAttr(szEl, 'val')) / 2 : (baseStyle.size || docDefaults.size || 11);
    const bold = bEl ? isToggleOn(bEl) : Boolean(baseStyle.bold);
    const italic = iEl ? isToggleOn(iEl) : Boolean(baseStyle.italic);
    const uVal = uEl ? String(getAttr(uEl, 'val') || 'single').toLowerCase() : '';
    const doubleUnderline = uVal === 'double';
    const underline = Boolean(linkUrl || (uEl && uVal !== 'none' && !doubleUnderline));
    const strikethrough = strikeEl ? isToggleOn(strikeEl) : false;
    const rawColor = getAttr(colorEl, 'val');
    const colorHex = (rawColor && rawColor !== 'auto') ? rawColor : (linkUrl ? '1155CC' : (baseStyle.color || docDefaults.color || '000000'));
    const color = parseColorRgb(colorHex);
    const hlKey = hlEl ? getAttr(hlEl, 'val') : null;
    const highlight = hlKey && HIGHLIGHT_MAP[hlKey] ? HIGHLIGHT_MAP[hlKey] : null;
    const vaVal = vaEl ? getAttr(vaEl, 'val') : null;
    const vertAlign = vaVal === 'superscript' || vaVal === 'subscript' ? vaVal : null;

    for (const rc of rEl.children) {
      if (rc.localName === 't') {
        runs.push({ text: rc.textContent || '', fontFamily, bold, italic, size, color, underline, doubleUnderline, strikethrough, highlight, vertAlign, linkUrl });
      } else if (rc.localName === 'tab') {
        runs.push({ text: '    ', fontFamily, bold, italic, size, color, linkUrl });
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
      const lineRaw = Number(getAttr(spacingEl, 'line'));
      const lineRule = String(getAttr(spacingEl, 'lineRule') || 'auto').toLowerCase();
      const lineMult = (lineRaw && lineRule === 'auto') ? Math.max(1.0, Math.min(2.5, lineRaw / 240)) : 1.2;
      const fixedLinePt = (lineRaw && (lineRule === 'exact' || lineRule === 'atleast')) ? twipsToPt(lineRaw, 0) : 0;

      const indEl = childByLocal(pPr, 'ind');
      const indLeft = twipsToPt(getAttr(indEl, 'left') ?? getAttr(indEl, 'start'), 0);
      const indRight = twipsToPt(getAttr(indEl, 'right') ?? getAttr(indEl, 'end'), 0);
      const indFirst = twipsToPt(getAttr(indEl, 'firstLine'), 0);
      const indHanging = twipsToPt(getAttr(indEl, 'hanging'), 0);
      const firstIndentOffset = indFirst > 0 ? indFirst : (indHanging > 0 ? -indHanging : 0);

      cursorY += beforePt;
      if (childByLocal(pPr, 'pageBreakBefore')) await newPage();

      const runs = [];
      const inlineImages = [];

      for (const child of node.children) {
        if (child.localName === 'r') {
          collectRunElements(child, baseStyle, null, runs, inlineImages);
        } else if (child.localName === 'hyperlink') {
          const rId = getAttr(child, 'id');
          const rel = rId ? rels.get(rId) : null;
          const candidate = rel?.target && (rel.targetMode === 'External' || /^https?:|^mailto:|^tel:|^sms:/i.test(rel.target))
            ? rel.target
            : null;
          const checked = candidate ? normalizeSafeUrl(candidate) : null;
          const linkUrl = checked?.ok ? checked.url : null;
          for (const hr of child.children) {
            if (hr.localName === 'r') collectRunElements(hr, baseStyle, linkUrl, runs, inlineImages);
          }
        }
      }

      const baseCw = Math.max(40, contentWidth() - indLeft - indRight);
      const firstLineMaxW = Math.max(40, baseCw - firstIndentOffset);
      const otherLineMaxW = Math.max(40, baseCw);

      const flushSegment = async (seg) => {
        if (!seg.length) {
          cursorY += 12;
          return;
        }
        const wrapped = await wrapRuns(seg, engine, firstLineMaxW, otherLineMaxW);
        for (let li = 0; li < wrapped.length; li++) {
          const wl = wrapped[li];
          const isLastLine = li === wrapped.length - 1;
          const maxSize = Math.max(8, ...wl.runs.map((r) => r.size));
          let lineH = maxSize * lineMult;
          if (lineRule === 'exact' && fixedLinePt > 0) lineH = fixedLinePt;
          else if (lineRule === 'atleast' && fixedLinePt > 0) lineH = Math.max(lineH, fixedLinePt);
          await ensureSpace(lineH);

          const availW = li === 0 ? firstLineMaxW : otherLineMaxW;
          const lineStartX = curSect.marginLeft + indLeft + (li === 0 ? firstIndentOffset : 0);
          const baselineY = cursorY + maxSize * 0.85;
          let x = lineStartX;
          let extraPerSpace = 0;

          if (jcVal === 'center') {
            x = lineStartX + Math.max(0, (availW - wl.width) / 2);
          } else if (jcVal === 'right' || jcVal === 'end') {
            x = lineStartX + Math.max(0, availW - wl.width);
          } else if ((jcVal === 'both' || jcVal === 'distribute' || jcVal === 'justify') && !isLastLine) {
            const spaceCount = wl.runs.filter((r) => r.text.trim() === '' && r.text.length > 0).length;
            const gap = availW - wl.width;
            if (spaceCount > 0 && gap > 0.5 && gap < availW * 0.45) {
              extraPerSpace = gap / spaceCount;
            }
          }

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
              doubleUnderline: r.doubleUnderline,
              strikethrough: r.strikethrough,
              highlight: r.highlight,
              vertAlign: r.vertAlign,
            });
            if (r.linkUrl && r.text.trim() && drawn > 0) {
              if (engine.drawLink({ x, y: cursorY, width: drawn, height: lineH, url: r.linkUrl })) {
                hyperlinkCount += 1;
              }
            }
            x += drawn;
            if (extraPerSpace > 0 && r.text.trim() === '' && r.text.length > 0) {
              x += extraPerSpace;
            }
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
          await newPage();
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
        const cw = contentWidth();
        const scale = Math.min(1, cw / Math.max(1, item.width));
        const dw = item.width * scale;
        const dh = item.height * scale;
        await ensureSpace(dh + 6);
        let ix = curSect.marginLeft;
        if (jcVal === 'center') ix = curSect.marginLeft + (cw - dw) / 2;
        else if (jcVal === 'right' || jcVal === 'end') ix = curSect.marginLeft + cw - dw;
        if (engine.drawImage(bytes, { x: ix, y: cursorY, width: dw, height: dh })) {
          cursorY += dh + 6;
          imageCount += 1;
        }
      }

      cursorY += afterPt;

      // Per-section break inside paragraph properties (w:pPr > w:sectPr).
      // Because pSect ends the CURRENT section, the NEXT section is allSect[sectIdx + 1].
      const pSect = childByLocal(pPr, 'sectPr');
      if (pSect && ni < nodes.length - 1) {
        sectIdx += 1;
        const nextSectEl = allSect[sectIdx] || pSect;
        const nextType = getAttr(childByLocal(nextSectEl, 'type'), 'val') || 'nextPage';
        curHF = await loadSectHeaderFooter(nextSectEl);
        if (nextType !== 'continuous') {
          await newPage(readSectMetrics(nextSectEl));
        } else {
          curSect = readSectMetrics(nextSectEl);
        }
      }
    } else if (node.localName === 'tbl') {
      tableCount += 1;
      const cwTotal = contentWidth();
      const rows = childrenByLocal(node, 'tr');
      const grid = childByLocal(node, 'tblGrid');
      const gridCols = childrenByLocal(grid, 'gridCol').map((c) => twipsToPt(getAttr(c, 'w'), 0));
      const rowSpanCounts = rows.map((r) =>
        childrenByLocal(r, 'tc').reduce((sum, tc) => {
          const gs = Number(getAttr(childByLocal(childByLocal(tc, 'tcPr'), 'gridSpan'), 'val')) || 1;
          return sum + gs;
        }, 0),
      );
      const maxCols = Math.max(1, gridCols.length, ...rowSpanCounts);
      const totalGridW = gridCols.reduce((a, b) => a + b, 0);
      const colWidths = gridCols.length === maxCols && totalGridW > 0
        ? gridCols.map((w) => (w / totalGridW) * cwTotal)
        : Array.from({ length: maxCols }, () => cwTotal / maxCols);

      let headerRowData = null;
      const drawPreparedRow = async (prepared, maxRowH) => {
        let x = curSect.marginLeft;
        for (const cell of prepared) {
          engine.drawRect({
            x,
            y: cursorY,
            width: cell.cw,
            height: maxRowH,
            fill: cell.shdFill,
            border: [191, 199, 209],
            borderWidth: 0.75,
          });
          const blockH = cell.wrapped.length * cell.lineH;
          let ty = cursorY + 5;
          if (cell.vAlign === 'center') ty = cursorY + (maxRowH - blockH) / 2;
          else if (cell.vAlign === 'bottom') ty = cursorY + maxRowH - blockH - 5;

          for (const wl of cell.wrapped) {
            let tx = x + 5;
            if (cell.firstJc === 'center') tx = x + Math.max(5, (cell.cw - wl.width) / 2);
            else if (cell.firstJc === 'right' || cell.firstJc === 'end') tx = x + Math.max(5, cell.cw - wl.width - 5);
            for (const r of wl.runs) {
              tx += await engine.drawText(r.text, {
                x: tx,
                y: ty + cell.cellSize * 0.85,
                size: r.size,
                fontFamily: r.fontFamily,
                bold: r.bold,
                italic: r.italic,
                color: r.color,
              });
            }
            ty += cell.lineH;
          }
          textCount += cell.txtLen;
          x += cell.cw;
        }
        cursorY += maxRowH;
      };

      for (let ri = 0; ri < rows.length; ri++) {
        const tr = rows[ri];
        const trPr = childByLocal(tr, 'trPr');
        const isTblHeader = Boolean(childByLocal(trPr, 'tblHeader'));
        const cells = childrenByLocal(tr, 'tc');
        // Pre-wrap every cell in this row to compute genuine dynamic rowHeight (zero truncation!).
        const prepared = [];
        let colCursor = 0;
        let maxRowH = 22;

        for (const tc of cells) {
          const tcPr = childByLocal(tc, 'tcPr');
          const gs = Math.max(1, Number(getAttr(childByLocal(tcPr, 'gridSpan'), 'val')) || 1);
          const endCol = Math.min(maxCols, colCursor + gs);
          const cw = colWidths.slice(colCursor, endCol).reduce((a, b) => a + b, 0) || (cwTotal / maxCols);
          const shdFill = validHexFill(getAttr(childByLocal(tcPr, 'shd'), 'fill'));
          const vAlign = getAttr(childByLocal(tcPr, 'vAlign'), 'val') || 'top';

          const txt = (tc?.textContent || '').replace(/\s+/g, ' ').trim();
          const firstP = childByLocal(tc, 'p');
          const firstJc = getAttr(childByLocal(childByLocal(firstP, 'pPr'), 'jc'), 'val') || 'left';
          const cellRPr = tc?.getElementsByTagNameNS?.('*', 'rPr')?.[0];
          const cellFont = resolveFontFromRFonts(childByLocal(cellRPr, 'rFonts'), themeFonts) || docDefaults.font || 'Times New Roman';
          const cellSz = childByLocal(cellRPr, 'sz');
          const cellSize = cellSz ? Number(getAttr(cellSz, 'val')) / 2 : 10;
          const cellBold = isToggleOn(childByLocal(cellRPr, 'b'));
          const cellItalic = isToggleOn(childByLocal(cellRPr, 'i'));
          const cellClrVal = getAttr(childByLocal(cellRPr, 'color'), 'val');
          const cellColor = (cellClrVal && cellClrVal !== 'auto') ? parseColorRgb(cellClrVal) : [0, 0, 0];

          const cellRuns = txt ? [{ text: txt, fontFamily: cellFont, bold: cellBold, italic: cellItalic, size: cellSize, color: cellColor }] : [];
          const wrapped = cellRuns.length ? await wrapRuns(cellRuns, engine, Math.max(16, cw - 10)) : [];
          const lineH = cellSize * 1.25;
          const neededH = Math.max(22, wrapped.length * lineH + 10);
          if (neededH > maxRowH) maxRowH = neededH;

          prepared.push({ cw, shdFill, vAlign, firstJc, wrapped, lineH, cellSize, txtLen: txt.length });
          colCursor = endCol;
        }

        if (ri === 0 && isTblHeader) {
          headerRowData = { prepared, maxRowH };
        }
        const prevPage = engine.getPageNumber();
        await ensureSpace(maxRowH);
        if (engine.getPageNumber() > prevPage && headerRowData && ri > 0) {
          await drawPreparedRow(headerRowData.prepared, headerRowData.maxRowH);
        }
        await drawPreparedRow(prepared, maxRowH);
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
      widthPt: curSect.pageWidth,
      heightPt: curSect.pageHeight,
      textCount,
      tableCount,
      imageCount,
      hyperlinkCount,
    },
  };
}
