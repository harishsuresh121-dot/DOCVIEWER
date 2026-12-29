// Native vector PPTX-to-PDF engine using JSZip + centralized embeddedPdfEngine (100% offline).
// Emits REAL searchable, selectable, copyable PDF text with genuinely embedded
// /FontFile2 TTF binaries (> 0 bytes), exact slide dimensions (1 pt = 12700 EMUs),
// backgrounds, shapes, bordered tables, Tamil/currency runs, and embedded images.

import JSZip from 'jszip';
import { createEmbeddedPdfDoc, parseColorRgb } from './embeddedPdfEngine.js';

const emuToPt = (val, fallback = 0) => {
  const n = Number(val);
  return Number.isFinite(n) ? n / 12700 : fallback;
};

function parseXml(xmlString) {
  return new DOMParser().parseFromString(xmlString, 'application/xml');
}

const NON_TAMIL_COMPLEX_SCRIPT_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u0900-\u097F\u0980-\u09FF\u0C00-\u0C7F\u0C80-\u0CFF\u0D00-\u0D7F\u4E00-\u9FFF]/;

function readThemeFonts(zip) {
  const result = { major: '', minor: '' };
  const themeFile = zip.file('ppt/theme/theme1.xml');
  if (!themeFile) return Promise.resolve(result);
  return themeFile.async('string').then((xml) => {
    const doc = parseXml(xml);
    const major = doc.getElementsByTagNameNS('*', 'majorFont')[0];
    const minor = doc.getElementsByTagNameNS('*', 'minorFont')[0];
    result.major = major?.getElementsByTagNameNS('*', 'latin')[0]?.getAttribute('typeface') || '';
    result.minor = minor?.getElementsByTagNameNS('*', 'latin')[0]?.getAttribute('typeface') || '';
    return result;
  }).catch(() => result);
}

/**
 * Convert a PPTX ArrayBuffer/Uint8Array into a genuine searchable vector PDF Blob
 * with REAL embedded TTF font binaries (> 0 bytes).
 * @param {ArrayBuffer|Uint8Array} data
 * @param {Function} progress
 * @param {{ fontMode?: 'compatible'|'exact'|'layout', fontLoader?: Function }} options
 */
export async function convertPptxToVectorPdf(data, progress = () => {}, options = {}) {
  const { fontMode = 'compatible', fontLoader = null } = options;
  const zip = await JSZip.loadAsync(data);
  const presXml = await zip.file('ppt/presentation.xml')?.async('string');
  if (!presXml) throw new Error('ppt/presentation.xml not found in PPTX.');

  const presDoc = parseXml(presXml);
  const sldSz = presDoc.getElementsByTagNameNS('*', 'sldSz')[0];
  const slideWidth = emuToPt(sldSz?.getAttribute('cx'), 720);
  const slideHeight = emuToPt(sldSz?.getAttribute('cy'), 540);

  const slideFiles = Object.keys(zip.files)
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
    .sort((a, b) => Number(a.match(/(\d+)/)?.[1] || 0) - Number(b.match(/(\d+)/)?.[1] || 0));

  if (!slideFiles.length) throw new Error('No slides found in PPTX.');

  const themeFonts = await readThemeFonts(zip);
  const engine = await createEmbeddedPdfDoc({
    widthPt: slideWidth,
    heightPt: slideHeight,
    fontMode,
    fontLoader,
  });

  const imageCache = new Map();
  let totalText = 0;
  let totalTables = 0;
  let totalImages = 0;

  for (let si = 0; si < slideFiles.length; si++) {
    progress(si + 1, slideFiles.length);
    if (si > 0) engine.addPage(slideWidth, slideHeight);

    const slidePath = slideFiles[si];
    const xml = await zip.file(slidePath).async('string');
    const slideDoc = parseXml(xml);

    const visibleText = Array.from(slideDoc.getElementsByTagNameNS('*', 't')).map((t) => t.textContent || '').join('');
    if (NON_TAMIL_COMPLEX_SCRIPT_RE.test(visibleText)) {
      const err = new Error('NON_WINANSI_SCRIPT');
      err.code = 'NON_WINANSI_SCRIPT';
      throw err;
    }

    const slideNum = slidePath.match(/slide(\d+)\.xml/i)?.[1];
    const relsPath = `ppt/slides/_rels/slide${slideNum}.xml.rels`;
    const relsXml = await zip.file(relsPath)?.async('string');
    const rels = new Map();
    if (relsXml) {
      const relDoc = parseXml(relsXml);
      for (const rel of relDoc.getElementsByTagNameNS('*', 'Relationship')) {
        rels.set(rel.getAttribute('Id'), rel.getAttribute('Target'));
      }
    }

    // Slide background color
    const bgEl = slideDoc.getElementsByTagNameNS('*', 'bg')[0];
    const bgRgb = bgEl?.getElementsByTagNameNS('*', 'srgbClr')[0]?.getAttribute('val');
    engine.drawRect({
      x: 0,
      y: 0,
      width: slideWidth,
      height: slideHeight,
      fill: bgRgb ? parseColorRgb(bgRgb, [255, 255, 255]) : [255, 255, 255],
    });

    // Embedded images (p:pic)
    for (const pic of slideDoc.getElementsByTagNameNS('*', 'pic')) {
      const blip = pic.getElementsByTagNameNS('*', 'blip')[0];
      const rId = blip?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed') || blip?.getAttribute('r:embed');
      const target = rels.get(rId);
      if (!target) continue;
      const resolvedPath = target.startsWith('../')
        ? `ppt/${target.replace(/^\.\.\//, '')}`
        : target.startsWith('ppt/')
          ? target
          : `ppt/slides/${target}`;
      let imgBytes = imageCache.get(resolvedPath);
      if (imgBytes === undefined) {
        const imgFile = zip.file(resolvedPath);
        imgBytes = imgFile ? new Uint8Array(await imgFile.async('arraybuffer')) : null;
        imageCache.set(resolvedPath, imgBytes);
      }
      if (!imgBytes) continue;
      const xfrm = pic.getElementsByTagNameNS('*', 'xfrm')[0];
      const off = xfrm?.getElementsByTagNameNS('*', 'off')[0];
      const ext = xfrm?.getElementsByTagNameNS('*', 'ext')[0];
      const x = emuToPt(off?.getAttribute('x'), 36);
      const yTop = emuToPt(off?.getAttribute('y'), 36);
      const w = emuToPt(ext?.getAttribute('cx'), 180);
      const h = emuToPt(ext?.getAttribute('cy'), 120);
      if (engine.drawImage(imgBytes, { x, y: yTop, width: w, height: h })) {
        totalImages += 1;
      }
    }

    // Text shapes (p:sp)
    for (const sp of slideDoc.getElementsByTagNameNS('*', 'sp')) {
      const txBody = sp.getElementsByTagNameNS('*', 'txBody')[0];
      if (!txBody) continue;
      const xfrm = sp.getElementsByTagNameNS('*', 'xfrm')[0];
      const off = xfrm?.getElementsByTagNameNS('*', 'off')[0];
      const ext = xfrm?.getElementsByTagNameNS('*', 'ext')[0];
      const x = emuToPt(off?.getAttribute('x'), 36);
      const yTop = emuToPt(off?.getAttribute('y'), 36);
      const w = emuToPt(ext?.getAttribute('cx'), slideWidth - 72);
      const h = emuToPt(ext?.getAttribute('cy'), 0);

      const spPr = sp.getElementsByTagNameNS('*', 'spPr')[0];
      const fillHex = spPr?.getElementsByTagNameNS('*', 'solidFill')[0]?.getElementsByTagNameNS('*', 'srgbClr')[0]?.getAttribute('val');
      const lnEl = spPr?.getElementsByTagNameNS('*', 'ln')[0];
      const borderHex = lnEl?.getElementsByTagNameNS('*', 'srgbClr')[0]?.getAttribute('val');
      if (h > 4 && (fillHex || borderHex)) {
        engine.drawRect({
          x,
          y: yTop,
          width: w,
          height: h,
          fill: fillHex ? parseColorRgb(fillHex) : null,
          border: borderHex ? parseColorRgb(borderHex) : null,
          borderWidth: borderHex ? Math.max(0.5, emuToPt(lnEl?.getAttribute('w'), 0.75)) : 0.75,
        });
      }

      let cursorY = yTop + 4;
      for (const p of txBody.getElementsByTagNameNS('*', 'p')) {
        const text = (p.textContent || '').trim();
        if (!text) {
          cursorY += 12;
          continue;
        }
        const rPr = p.getElementsByTagNameNS('*', 'rPr')[0];
        const sz = rPr?.getAttribute('sz') ? Number(rPr.getAttribute('sz')) / 100 : 16;
        const bold = rPr?.getAttribute('b') === '1' || rPr?.getAttribute('b') === 'true';
        const italic = rPr?.getAttribute('i') === '1' || rPr?.getAttribute('i') === 'true';
        const clr = rPr?.getElementsByTagNameNS('*', 'srgbClr')[0]?.getAttribute('val');
        const fontName = rPr?.getElementsByTagNameNS('*', 'latin')[0]?.getAttribute('typeface')
          || (sz >= 22 ? themeFonts.major : themeFonts.minor)
          || 'Calibri';
        const align = p.getElementsByTagNameNS('*', 'pPr')[0]?.getAttribute('algn') || 'l';
        const maxW = Math.max(60, w);
        const words = text.split(/\s+/);
        const wrappedLines = [];
        let cur = '';
        for (const word of words) {
          const next = cur ? `${cur} ${word}` : word;
          const nw = await engine.measureMixed(next, fontName, bold, italic, sz);
          if (cur && nw > maxW) {
            wrappedLines.push(cur);
            cur = word;
          } else {
            cur = next;
          }
        }
        if (cur) wrappedLines.push(cur);
        for (const wl of wrappedLines) {
          const tw = await engine.measureMixed(wl, fontName, bold, italic, sz);
          const dx = align === 'ctr' ? x + Math.max(0, (maxW - tw) / 2)
            : align === 'r' ? x + Math.max(0, maxW - tw)
              : x;
          await engine.drawText(wl, {
            x: dx,
            y: cursorY + sz * 0.9,
            size: sz,
            fontFamily: fontName,
            bold,
            italic,
            color: parseColorRgb(clr, [0, 0, 0]),
          });
          totalText += wl.length;
          cursorY += sz * 1.3;
        }
      }
    }

    // Tables (p:graphicFrame > ... > a:tbl)
    for (const gf of slideDoc.getElementsByTagNameNS('*', 'graphicFrame')) {
      const tbl = gf.getElementsByTagNameNS('*', 'tbl')[0];
      if (!tbl) continue;
      totalTables += 1;
      const xfrm = gf.getElementsByTagNameNS('*', 'xfrm')[0];
      const off = xfrm?.getElementsByTagNameNS('*', 'off')[0];
      const startX = emuToPt(off?.getAttribute('x'), 36);
      let cursorY = emuToPt(off?.getAttribute('y'), 140);
      const gridCols = Array.from(tbl.getElementsByTagNameNS('*', 'gridCol')).map((c) => emuToPt(c.getAttribute('w'), 100));
      const rows = Array.from(tbl.getElementsByTagNameNS('*', 'tr'));

      for (const tr of rows) {
        const rh = Math.max(22, emuToPt(tr.getAttribute('h'), 26));
        const cells = Array.from(tr.getElementsByTagNameNS('*', 'tc'));
        let cx = startX;
        for (let ci = 0; ci < cells.length; ci++) {
          const cw = gridCols[ci] || 100;
          engine.drawRect({
            x: cx,
            y: cursorY,
            width: cw,
            height: rh,
            border: [178, 184, 194],
            borderWidth: 0.75,
          });
          const tc = cells[ci];
          const txt = (tc.textContent || '').replace(/\s+/g, ' ').trim();
          const latin = tc.getElementsByTagNameNS('*', 'latin')[0];
          const rPr = tc.getElementsByTagNameNS('*', 'rPr')[0];
          const cellFont = latin?.getAttribute('typeface') || themeFonts.minor || 'Calibri';
          const cellBold = rPr?.getAttribute('b') === '1';
          const cellItalic = rPr?.getAttribute('i') === '1';
          const cellSize = rPr?.getAttribute('sz') ? Math.max(7, Math.min(28, Number(rPr.getAttribute('sz')) / 100)) : 11;
          if (txt) {
            await engine.drawText(txt.slice(0, 60), {
              x: cx + 6,
              y: cursorY + (rh + cellSize * 0.65) / 2,
              size: cellSize,
              fontFamily: cellFont,
              bold: cellBold,
              italic: cellItalic,
              color: [0, 0, 0],
            });
            totalText += txt.length;
          }
          cx += cw;
        }
        cursorY += rh;
      }
    }
  }

  const saved = await engine.save();
  return {
    blob: saved.blob,
    bytes: saved.bytes,
    fontReport: saved.fontReport,
    stats: {
      pages: saved.pages,
      widthPt: slideWidth,
      heightPt: slideHeight,
      textCount: totalText,
      tableCount: totalTables,
      imageCount: totalImages,
    },
  };
}
