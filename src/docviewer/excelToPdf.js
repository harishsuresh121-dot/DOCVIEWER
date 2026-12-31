// Native vector Excel/CSV-to-PDF engine using SheetJS (xlsx) + JSZip +
// centralized embeddedPdfEngine (100% offline).
// Emits REAL searchable, selectable PDF text with genuinely embedded /FontFile2 TTF
// binaries (> 0 bytes), reads workbook fonts from xl/styles.xml, preserves gridlines,
// merged cells, cell styles (fill/color/bold/italic/alignment), multi-line text wrap,
// clickable hyperlinks, and original column widths / row heights.
// Does NOT invent worksheet titles or page numbers unless explicitly requested!

import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import { createEmbeddedPdfDoc, parseColorRgb } from './embeddedPdfEngine.js';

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

function xlsxColorToRgb(colorObj, fallback = null) {
  if (!colorObj || typeof colorObj !== 'object') return fallback;
  const raw = String(colorObj.rgb || '').trim();
  if (!raw) return fallback;
  const hex = raw.length === 8 ? raw.slice(2) : raw;
  return /^[0-9a-f]{6}$/i.test(hex) ? parseColorRgb(hex, fallback) : fallback;
}

async function wrapCellText(engine, rawText, fontFamily, bold, italic, size, maxWidth) {
  const safeMax = Math.max(8, maxWidth);
  const paragraphs = String(rawText || '').replace(/\r/g, '').split('\n');
  const lines = [];
  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let cur = '';
    for (const word of words) {
      const next = cur ? `${cur} ${word}` : word;
      if (!cur || (await engine.measureMixed(next, fontFamily, bold, italic, size)) <= safeMax) {
        cur = next;
      } else {
        lines.push(cur);
        cur = word;
      }
    }
    if (cur) lines.push(cur);
  }
  return lines;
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
  let totalLinks = 0;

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
    const lineH = fontSize * 1.25;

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
      if (metaRows[r]?.hidden) continue;
      const baseRowH = metaRows[r]?.hpt > 0
        ? Math.max(14, metaRows[r].hpt)
        : metaRows[r]?.hpx > 0
          ? Math.max(14, metaRows[r].hpx * 0.75)
          : defaultRowH;
      const row = Array.isArray(rows[r]) ? rows[r] : [];
      const isHeader = r === 0;
      totalRows += 1;

      const prepared = [];
      let rowH = baseRowH;
      for (let c = 0; c < colCount; c++) {
        const key = `${r}:${c}`;
        if (skipCells.has(key)) continue;
        const span = spanMap.get(key) || { rSpan: 1, cSpan: 1 };
        const cellW = colWidths.slice(c, Math.min(colCount, c + span.cSpan)).reduce((s, w) => s + w, 0);
        const addr = XLSX.utils.encode_cell({ r, c });
        const cellObj = ws[addr];
        const style = cellObj?.s || {};
        const bold = style.font?.bold !== undefined ? Boolean(style.font.bold) : isHeader;
        const italic = Boolean(style.font?.italic);
        const fontFamily = style.font?.name || defaultFont;
        const linkUrl = cellObj?.l?.Target && /^https?:|^mailto:|^tel:/i.test(cellObj.l.Target) ? cellObj.l.Target : null;
        const textColor = linkUrl
          ? [17, 85, 204]
          : xlsxColorToRgb(style.font?.color, [20, 23, 28]);
        const fill = xlsxColorToRgb(style.fill?.fgColor, isHeader ? [242, 245, 247] : null);
        const align = style.alignment?.horizontal || (cellObj?.t === 'n' ? 'right' : 'left');

        const rawText = String(row[c] ?? '').trim();
        const wrapped = rawText
          ? await wrapCellText(engine, rawText, fontFamily, bold, italic, fontSize, cellW - 8)
          : [];
        if (span.rSpan === 1 && wrapped.length > 1) {
          rowH = Math.max(rowH, wrapped.length * lineH + 8);
        }
        prepared.push({ c, span, cellW, bold, italic, fontFamily, textColor, fill, align, linkUrl, rawText, wrapped });
      }

      if (y + rowH > pageH - margin - (includePageNumbers ? 16 : 0)) {
        engine.addPage(pageW, pageH);
        y = margin;
      }

      for (const cell of prepared) {
        const cellH = rowH * cell.span.rSpan;
        const x = colOffsets[cell.c];
        engine.drawRect({
          x,
          y,
          width: cell.cellW,
          height: cellH,
          fill: cell.fill,
          border: [209, 214, 222],
          borderWidth: 0.5,
        });
        if (cell.wrapped.length) {
          totalCells += 1;
          let ty = y + Math.max(4, (cellH - cell.wrapped.length * lineH) / 2);
          for (const line of cell.wrapped) {
            if (line) {
              const lw = await engine.measureMixed(line, cell.fontFamily, cell.bold, cell.italic, fontSize);
              let tx = x + 4;
              if (cell.align === 'center') tx = x + Math.max(4, (cell.cellW - lw) / 2);
              else if (cell.align === 'right') tx = x + Math.max(4, cell.cellW - lw - 4);
              await engine.drawText(line, {
                x: tx,
                y: ty + fontSize * 0.85,
                size: fontSize,
                fontFamily: cell.fontFamily,
                bold: cell.bold,
                italic: cell.italic,
                underline: Boolean(cell.linkUrl),
                color: cell.textColor,
              });
            }
            ty += lineH;
          }
          if (cell.linkUrl) {
            if (engine.drawLink({ x, y, width: cell.cellW, height: cellH, url: cell.linkUrl })) {
              totalLinks += 1;
            }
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
      hyperlinkCount: totalLinks,
      defaultFont,
    },
  };
}
