// Native vector Excel/CSV-to-PDF engine using SheetJS (xlsx) + JSZip +
// centralized embeddedPdfEngine (100% offline).
// Emits REAL searchable, selectable PDF text with genuinely embedded /FontFile2 TTF
// binaries (> 0 bytes), reads workbook fonts from xl/styles.xml, preserves gridlines,
// merged cells, and original column widths / row heights.
// Does NOT invent worksheet titles or page numbers unless explicitly requested!

import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import { createEmbeddedPdfDoc } from './embeddedPdfEngine.js';

async function readWorkbookDefaultFont(data) {
  try {
    const zip = await JSZip.loadAsync(data);
    const stylesXml = await zip.file('xl/styles.xml')?.async('string');
    if (stylesXml) {
      const m = stylesXml.match(/<font\b[\s\S]*?<name[^>]*val="([^"]+)"/i);
      if (m && m[1]) return m[1].trim();
    }
    const themeXml = await zip.file('xl/theme/theme1.xml')?.async('string');
    if (themeXml) {
      const m = themeXml.match(/<a:minorFont[\s\S]*?<a:latin[^>]*typeface="([^"]+)"/i);
      if (m && m[1]) return m[1].trim();
    }
  } catch {
    /* Non-ZIP formats like CSV fall back cleanly. */
  }
  return 'Calibri';
}

async function clipTextToWidth(engine, text, fontFamily, bold, size, maxWidth) {
  if (!text || maxWidth <= 2) return '';
  if ((await engine.measureMixed(text, fontFamily, bold, false, size)) <= maxWidth) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = `${text.slice(0, mid)}...`;
    if ((await engine.measureMixed(candidate, fontFamily, bold, false, size)) <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? `${text.slice(0, lo)}...` : '';
}

/**
 * Convert an XLSX/XLS/CSV ArrayBuffer into a genuine searchable vector PDF Blob
 * with REAL embedded TTF font binaries (> 0 bytes).
 */
export async function convertExcelToVectorPdf(data, options = {}) {
  const {
    sheet = '',
    fitAllColumns = true,
    includeSheetTitle = false,
    includePageNumbers = false,
    fontMode = 'compatible',
    fontLoader = null,
    progress = () => {},
  } = options;

  const wb = XLSX.read(data, { type: 'array', cellStyles: true });
  const targetNames = sheet && wb.Sheets[sheet] ? [sheet] : wb.SheetNames;
  if (!targetNames.length) throw new Error('No worksheets found in this spreadsheet.');

  const defaultFont = await readWorkbookDefaultFont(data);

  // Determine initial page size from first sheet column count
  const firstRows = XLSX.utils.sheet_to_json(wb.Sheets[targetNames[0]], { header: 1, raw: false, defval: '' });
  const firstCols = Math.max(1, ...firstRows.map((r) => (Array.isArray(r) ? r.length : 1)));
  const firstLandscape = firstCols > 5;
  const engine = await createEmbeddedPdfDoc({
    widthPt: firstLandscape ? 841.89 : 595.28,
    heightPt: firstLandscape ? 595.28 : 841.89,
    fontMode,
    fontLoader,
  });

  let totalCells = 0;
  let totalRows = 0;

  for (let si = 0; si < targetNames.length; si++) {
    const name = targetNames[si];
    progress(si + 1, targetNames.length);
    const ws = wb.Sheets[name];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
    const colCount = Math.max(1, ...rows.map((r) => (Array.isArray(r) ? r.length : 1)));
    const landscape = colCount > 5;
    const pageW = landscape ? 841.89 : 595.28;
    const pageH = landscape ? 595.28 : 841.89;
    const margin = 36;
    const usableW = pageW - margin * 2;

    if (si > 0) engine.addPage(pageW, pageH);

    const metaCols = Array.isArray(ws['!cols']) ? ws['!cols'] : [];
    const rawColPts = Array.from({ length: colCount }, (_, c) => {
      const m = metaCols[c];
      if (m?.wpx > 0) return m.wpx * 0.75;
      if (m?.wch > 0) return Math.max(36, m.wch * 6.0);
      let maxLen = 6;
      for (let r = 0; r < Math.min(rows.length, 60); r++) {
        maxLen = Math.max(maxLen, String(rows[r]?.[c] ?? '').length);
      }
      return Math.max(48, Math.min(180, maxLen * 5.6 + 12));
    });
    const rawTotalW = rawColPts.reduce((s, w) => s + w, 0) || usableW;
    const colWidths = fitAllColumns
      ? rawColPts.map((w) => (w / rawTotalW) * usableW)
      : rawColPts;
    const colOffsets = [];
    let accX = margin;
    for (let c = 0; c < colCount; c++) {
      colOffsets.push(accX);
      accX += colWidths[c];
    }

    const merges = Array.isArray(ws['!merges']) ? ws['!merges'] : [];
    const skipCells = new Set();
    const spanMap = new Map();
    for (const m of merges) {
      const rSpan = Math.max(1, m.e.r - m.s.r + 1);
      const cSpan = Math.max(1, m.e.c - m.s.c + 1);
      spanMap.set(`${m.s.r}:${m.s.c}`, { rSpan, cSpan });
      for (let rr = m.s.r; rr <= m.e.r; rr++) {
        for (let cc = m.s.c; cc <= m.e.c; cc++) {
          if (rr !== m.s.r || cc !== m.s.c) skipCells.add(`${rr}:${cc}`);
        }
      }
    }

    const metaRows = Array.isArray(ws['!rows']) ? ws['!rows'] : [];
    const fontSize = colCount > 10 ? 7 : colCount > 7 ? 8 : 9;
    const defaultRowH = Math.max(16, fontSize + 9);

    let y = margin;

    if (includeSheetTitle) {
      await engine.drawText(String(name), {
        x: margin,
        y: y + 12,
        size: 13,
        fontFamily: defaultFont,
        bold: true,
        color: [20, 23, 28],
      });
      y += 24;
    }

    if (!rows.length) continue;

    for (let r = 0; r < rows.length; r++) {
      const rowH = metaRows[r]?.hpt > 0
        ? Math.max(14, metaRows[r].hpt)
        : metaRows[r]?.hpx > 0
          ? Math.max(14, metaRows[r].hpx * 0.75)
          : defaultRowH;

      if (y + rowH > pageH - margin - (includePageNumbers ? 16 : 0)) {
        engine.addPage(pageW, pageH);
        y = margin;
      }
      const row = Array.isArray(rows[r]) ? rows[r] : [];
      const isHeader = r === 0;
      totalRows += 1;

      for (let c = 0; c < colCount; c++) {
        const key = `${r}:${c}`;
        if (skipCells.has(key)) continue;
        const span = spanMap.get(key) || { rSpan: 1, cSpan: 1 };
        const cellW = colWidths.slice(c, Math.min(colCount, c + span.cSpan)).reduce((s, w) => s + w, 0);
        const cellH = rowH * span.rSpan;
        const x = colOffsets[c];
        engine.drawRect({
          x,
          y,
          width: cellW,
          height: cellH,
          fill: isHeader ? [242, 245, 247] : null,
          border: [209, 214, 222],
          borderWidth: 0.5,
        });
        const rawText = String(row[c] ?? '').replace(/[\r\n]+/g, ' ').trim();
        if (rawText) {
          totalCells += 1;
          const clipped = await clipTextToWidth(engine, rawText, defaultFont, isHeader, fontSize, cellW - 8);
          if (clipped) {
            await engine.drawText(clipped, {
              x: x + 4,
              y: y + (cellH + fontSize * 0.65) / 2,
              size: fontSize,
              fontFamily: defaultFont,
              bold: isHeader,
              color: [20, 23, 28],
            });
          }
        }
      }
      y += rowH;
    }
  }

  if (includePageNumbers) {
    const total = engine.doc.getNumberOfPages();
    for (let i = 1; i <= total; i++) {
      engine.doc.setPage(i);
      const sz = engine.doc.internal.pageSize;
      const label = `Page ${i} of ${total}`;
      const lw = await engine.measureMixed(label, defaultFont, false, false, 8);
      await engine.drawText(label, {
        x: (sz.getWidth() - lw) / 2,
        y: sz.getHeight() - 18,
        size: 8,
        fontFamily: defaultFont,
        color: [115, 120, 128],
      });
    }
  }

  const saved = await engine.save();
  return {
    blob: saved.blob,
    bytes: saved.bytes,
    fontReport: saved.fontReport,
    stats: {
      pages: saved.pages,
      sheets: targetNames.length,
      rows: totalRows,
      cells: totalCells,
      defaultFont,
    },
  };
}
