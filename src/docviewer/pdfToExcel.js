// Pure-JS local PDF-to-TXT and PDF-to-Excel (.xlsx) utilities.
// Uses structured line/column extraction from pdfToDocx.js and SheetJS (xlsx).
// Detects genuine bordered & borderless tables (including 2x2 tables with cell padding),
// rejects isolated left/right prose pairs, preserves leading zeros on IDs/codes,
// and never invents formulas.

import { extractTokens, groupIntoLines, splitLineIntoCells } from './pdfToDocx.js';

/** Convert a page's pdfjs text items into reading-order plain text. */
export function pdfItemsToText(items = [], styles = {}) {
  const tokens = extractTokens(items, styles);
  const lines = groupIntoLines(tokens);
  return lines
    .map((line) => {
      const cells = splitLineIntoCells(line);
      return cells
        .map((c) => c.tokens.map((t) => t.text).join('').replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .join('\t');
    })
    .filter(Boolean)
    .join('\n');
}

function parseCellValue(raw) {
  // Preserve leading zeros on IDs/postal codes/phone numbers as text.
  if (/^0\d+$/.test(raw)) return raw;
  // Convert clean numeric values into real Excel numbers.
  if (/^-?\d{1,3}(?:,\d{3})*(?:\.\d+)?$/.test(raw)) {
    const n = Number(raw.replace(/,/g, ''));
    if (Number.isFinite(n)) return n;
  }
  if (/^-?\d+(?:\.\d+)?$/.test(raw)) {
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return raw;
}

function sharesColumnAnchors(a, b, tol = 20) {
  if (!a || !b || a.cells.length !== b.cells.length || a.cells.length < 2) return false;
  return a.cells.every((cell, idx) => Math.abs((cell.x || 0) - (b.cells[idx].x || 0)) <= tol);
}

function isVerticallyClose(a, b) {
  if (!a || !b || b.cells.length < 2) return false;
  const vGap = Math.abs((a.line.y || 0) - (b.line.y || 0));
  const maxGap = Math.max((a.line.size || 11) * 4.5, 56);
  return vGap <= maxGap;
}

/**
 * Convert a page's pdfjs text items into structured row/column arrays suitable
 * for real editable Excel cells. Preserves leading zeros as strings.
 */
export function pdfItemsToSheetRows(items = [], styles = {}, options = {}) {
  const { tablesOnly = false } = options;
  const tokens = extractTokens(items, styles);
  const lines = groupIntoLines(tokens);
  const enriched = lines.map((line) => ({ line, cells: splitLineIntoCells(line) }));
  const rows = [];

  for (let i = 0; i < enriched.length; i++) {
    const cur = enriched[i];
    const { cells } = cur;
    if (tablesOnly) {
      if (cells.length < 2) continue;
      if (cells.length === 2) {
        const prev = i > 0 ? enriched[i - 1] : null;
        const next = i < enriched.length - 1 ? enriched[i + 1] : null;
        const adjacentMatch =
          (prev && prev.cells.length >= 2 && isVerticallyClose(cur, prev) && (sharesColumnAnchors(cur, prev) || Math.abs(cur.line.y - prev.line.y) <= Math.max((cur.line.size || 11) * 2.6, 30))) ||
          (next && next.cells.length >= 2 && isVerticallyClose(cur, next) && (sharesColumnAnchors(cur, next) || Math.abs(cur.line.y - next.line.y) <= Math.max((cur.line.size || 11) * 2.6, 30)));
        const anyAlignedRow = enriched.some((other, j) => j !== i && sharesColumnAnchors(cur, other));
        // Keep the row if it aligns with another table row (even with tall cell padding),
        // otherwise reject isolated left/right prose/header pairs.
        if (!adjacentMatch && !anyAlignedRow) continue;
      }
    }
    const values = cells.map((cell) => {
      const raw = cell.tokens.map((t) => t.text).join('').replace(/\s+/g, ' ').trim();
      return parseCellValue(raw);
    });
    if (values.some((v) => v !== '')) rows.push(values);
  }
  return rows;
}

/** Build a genuine editable XLSX Blob from an array of pages ({ name, items, styles }). */
export async function buildXlsxFromPdfPages(pages = [], options = {}) {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  let totalRows = 0;

  pages.forEach((page, idx) => {
    const rows = pdfItemsToSheetRows(page.items || [], page.styles || {}, options);
    totalRows += rows.length;
    const sheetData = rows.length ? rows : [['[No matching table rows detected on this page]']];
    const ws = XLSX.utils.aoa_to_sheet(sheetData);
    // Estimate readable column widths from content length.
    const maxCols = Math.max(1, ...sheetData.map((r) => r.length));
    ws['!cols'] = Array.from({ length: maxCols }, (_, colIdx) => {
      const maxLen = Math.max(10, ...sheetData.map((r) => String(r[colIdx] ?? '').length));
      return { wch: Math.min(60, maxLen + 2) };
    });
    const sheetName = (page.name || `Page ${idx + 1}`).replace(/[\\/?*[\]:]/g, '').slice(0, 31);
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
  });

  if (options.tablesOnly && totalRows === 0) {
    throw new Error('No tables detected in this PDF. Try "Complete page content" mode instead.');
  }

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
