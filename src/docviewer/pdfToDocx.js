// Structured, local PDF-to-DOCX reconstruction engine for DOCVIEWER.
// Reconstructs PDF pages into genuine, editable Word (.docx) documents:
// - Per-page type detection (digital / scanned / mixed)
// - Repeated header & footer extraction into real DOCX Header/Footer parts
// - Mixed-style TextRuns (font family, half-point size, bold, italic, color)
// - Real Headings (H1/H2/H3), alignment (left/center/right), bullet & numbered lists
// - Real editable <w:tbl> tables with proportional widths and borders
// - Exact unit conversions (1 pt = 20 twips, 1 pt = 2 half-points)
// - Post-generation Open XML structural validator (rejects image-only output for digital PDFs)

import JSZip from 'jszip';
import { normalizeFontName, isGenericFont } from './fontEngine.js';

const BULLET_RE = /^(?:[\u2022\u2023\u25E6\u2043\u2219\u25AA\u25CF\u25CB\u25A0\u2013\u2014\-*])\s+(.*)$/;
const NUMBERED_RE = /^(\d{1,3}[.)]|[a-zA-Z][.)])\s+(.*)$/;

function median(values) {
  if (!values.length) return 11;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function rgbToHex(r, g, b) {
  const clamp = (n) => Math.max(0, Math.min(255, Math.round(n)));
  return [clamp(r), clamp(g), clamp(b)].map((n) => n.toString(16).padStart(2, '0')).join('').toUpperCase();
}

/**
 * Classify a PDF page as 'digital', 'scanned', or 'mixed'.
 * @param {Array} textItems pdfjs textContent.items
 * @param {number} imageCount number of embedded image XObjects on the page
 */
export function classifyPdfPage(textItems = [], imageCount = 0) {
  const charCount = textItems.reduce((sum, item) => sum + (typeof item?.str === 'string' ? item.str.trim().length : 0), 0);
  if (charCount === 0) return 'scanned';
  if (imageCount > 0 && charCount < 120) return 'mixed';
  return 'digital';
}

/** Extract clean tokens with style metadata from pdfjs getTextContent(). */
export function extractTokens(items = [], styles = {}) {
  const tokens = [];
  for (const item of items) {
    if (typeof item?.str !== 'string' || !Array.isArray(item.transform)) continue;
    if (!item.str.length) continue;
    const rawSize = Math.hypot(item.transform[0], item.transform[1]) || item.height || 11;
    const size = Math.max(6, Math.min(72, rawSize));
    const rawFamily = styles?.[item.fontName]?.fontFamily || '';
    const cleanFamily = normalizeFontName(rawFamily);
    const fontHint = `${item.fontName || ''} ${rawFamily}`;
    // IMPORTANT: check sans-serif BEFORE serif because "sans-serif" matches /serif/i!
    const mappedFont = cleanFamily && !isGenericFont(cleanFamily)
      ? cleanFamily
      : /helvetica/i.test(fontHint)
        ? 'Helvetica'
        : /sans-serif|arial|calibri|roboto|inter/i.test(fontHint)
          ? 'Helvetica'
          : /mono|courier/i.test(fontHint)
            ? 'Courier New'
            : /\bserif\b|times|georgia|cambria/i.test(fontHint)
              ? 'Times New Roman'
              : 'Helvetica';
    const width = item.width > 0 ? item.width : item.str.length * size * 0.48;
    const color = Array.isArray(item.color) && item.color.length >= 3
      ? rgbToHex(item.color[0], item.color[1], item.color[2])
      : undefined;

    tokens.push({
      text: item.str,
      x: item.transform[4],
      y: item.transform[5],
      endX: item.transform[4] + width,
      width,
      size,
      font: mappedFont,
      bold: /bold|black|heavy|semibold|demi/i.test(fontHint),
      italic: /italic|oblique/i.test(fontHint),
      color: color && color !== '000000' ? color : undefined,
    });
  }
  return tokens.filter((t) => t.text.trim().length > 0);
}

/** Group tokens into visual lines ordered top-to-bottom, left-to-right. */
export function groupIntoLines(tokens) {
  if (!tokens.length) return [];
  const sorted = [...tokens].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const tok of sorted) {
    const last = lines[lines.length - 1];
    const tol = Math.max(2.5, Math.min(last?.size || tok.size, tok.size) * 0.48);
    if (last && Math.abs(last.y - tok.y) <= tol) {
      last.tokens.push(tok);
      last.size = Math.max(last.size, tok.size);
    } else {
      lines.push({ y: tok.y, size: tok.size, tokens: [tok] });
    }
  }
  for (const line of lines) {
    line.tokens.sort((a, b) => a.x - b.x);
  }
  return lines;
}

/**
 * Detect repeated headers and footers across multi-page PDFs.
 * Returns normalized text signatures appearing in the top 10% or bottom 10% of >= 2 pages.
 * @param {Array<{tokens: Array, height: number}>} pages
 */
export function detectHeadersFooters(pages = []) {
  if (pages.length < 2) return { headerTexts: new Set(), footerTexts: new Set(), headerSample: '', footerSample: '' };
  const headerCounts = new Map();
  const footerCounts = new Map();
  const headerSamples = new Map();
  const footerSamples = new Map();

  for (const page of pages) {
    const h = page.height || 841.89;
    const lines = groupIntoLines(page.tokens || []);
    const seenH = new Set();
    const seenF = new Set();
    for (const line of lines) {
      const raw = line.tokens.map((t) => t.text).join('').replace(/\s+/g, ' ').trim();
      if (!raw || raw.length > 140) continue;
      // Only normalize explicit page-number patterns ("Page 1 of 3"),
      // NEVER strip numbers inside distinct headings like "DOCVIEWER Test 1" vs "DOCVIEWER Test 2"!
      const sig = raw
        .replace(/\bpage\s+\d+(?:\s*(?:of|\/)\s*\d+)?\b/gi, 'page #')
        .toLowerCase();
      if (line.y >= h * 0.9 && !seenH.has(sig)) {
        seenH.add(sig);
        headerCounts.set(sig, (headerCounts.get(sig) || 0) + 1);
        if (!headerSamples.has(sig)) headerSamples.set(sig, raw);
      } else if (line.y <= h * 0.1 && !seenF.has(sig)) {
        seenF.add(sig);
        footerCounts.set(sig, (footerCounts.get(sig) || 0) + 1);
        if (!footerSamples.has(sig)) footerSamples.set(sig, raw);
      }
    }
  }

  const threshold = Math.max(2, Math.floor(pages.length * 0.6));
  const headerTexts = new Set();
  const footerTexts = new Set();
  let headerSample = '';
  let footerSample = '';

  for (const [sig, count] of headerCounts) {
    if (count >= threshold) {
      headerTexts.add(sig);
      if (!headerSample) headerSample = headerSamples.get(sig);
    }
  }
  for (const [sig, count] of footerCounts) {
    if (count >= threshold) {
      footerTexts.add(sig);
      if (!footerSample) footerSample = footerSamples.get(sig);
    }
  }
  return { headerTexts, footerTexts, headerSample, footerSample };
}

/** Split a visual line into horizontal cell segments separated by large column gaps. */
export function splitLineIntoCells(line) {
  const cells = [];
  let current = null;
  for (const tok of line.tokens) {
    const gap = current ? tok.x - current.endX : 0;
    const isColumnBreak = current && gap > Math.max(12, tok.size * 1.4);
    if (!current || isColumnBreak) {
      if (current) cells.push(current);
      current = {
        x: tok.x,
        endX: tok.endX,
        y: line.y,
        size: tok.size,
        tokens: [tok],
      };
    } else {
      if (gap > tok.size * 0.2 && !current.tokens[current.tokens.length - 1].text.endsWith(' ') && !tok.text.startsWith(' ')) {
        current.tokens.push({ ...tok, text: ' ', isSpace: true, width: gap });
      }
      current.tokens.push(tok);
      current.endX = Math.max(current.endX, tok.endX);
      current.size = Math.max(current.size, tok.size);
    }
  }
  if (current) cells.push(current);
  return cells;
}

/** Merge consecutive tokens with identical styles into compact TextRun descriptors. */
export function tokensToRuns(tokens) {
  const runs = [];
  for (const tok of tokens) {
    const last = runs[runs.length - 1];
    const sameStyle = last &&
      last.bold === Boolean(tok.bold) &&
      last.italic === Boolean(tok.italic) &&
      last.font === tok.font &&
      Math.abs(last.size - tok.size) < 0.4 &&
      last.color === tok.color;
    if (sameStyle) {
      last.text += tok.text;
    } else {
      runs.push({
        text: tok.text,
        bold: Boolean(tok.bold),
        italic: Boolean(tok.italic),
        font: tok.font,
        size: tok.size,
        color: tok.color,
      });
    }
  }
  return runs;
}

function cellText(cell) {
  return cell.tokens.map((t) => t.text).join('').replace(/\s+/g, ' ').trim();
}

function detectAlignment(lineStartX, lineEndX, marginLeft, marginRight, pageWidth) {
  const contentWidth = Math.max(100, pageWidth - marginLeft - marginRight);
  const lineWidth = Math.max(0, lineEndX - lineStartX);
  if (lineWidth >= contentWidth * 0.86) return 'left';
  const leftGap = lineStartX - marginLeft;
  const rightGap = (pageWidth - marginRight) - lineEndX;
  if (leftGap > 18 && rightGap > 18 && Math.abs(leftGap - rightGap) <= Math.max(24, contentWidth * 0.08)) {
    return 'center';
  }
  if (leftGap > contentWidth * 0.4 && rightGap < 24) {
    return 'right';
  }
  return 'left';
}

function clusterColumns(tableRows) {
  const anchors = [];
  for (const row of tableRows) {
    for (const cell of row.cells) {
      const match = anchors.find((a) => Math.abs(a.x - cell.x) <= 24);
      if (match) {
        match.x = (match.x * match.count + cell.x) / (match.count + 1);
        match.maxEnd = Math.max(match.maxEnd, cell.endX);
        match.count += 1;
      } else {
        anchors.push({ x: cell.x, maxEnd: cell.endX, count: 1 });
      }
    }
  }
  anchors.sort((a, b) => a.x - b.x);
  return anchors;
}

/**
 * Analyze a PDF page's text content into structured document blocks:
 * { margins, bodySize, fonts, blocks: [ { type: 'paragraph'|'heading'|'table'|'list', ... } ] }
 */
export function analyzePdfPage(items = [], styles = {}, pageWidth = 595.28, pageHeight = 841.89, headerFooter = null, vectorData = null) {
  const tokens = extractTokens(items, styles);
  if (!tokens.length) {
    return {
      margins: { top: 720, bottom: 720, left: 720, right: 720, header: 360, footer: 360 },
      bodySize: 11,
      fonts: [],
      blocks: [],
    };
  }

  const fonts = [...new Set(tokens.map((t) => t.font).filter(Boolean))];
  const bodySize = median(tokens.map((t) => t.size));

  let lines = groupIntoLines(tokens);
  if (headerFooter && (headerFooter.headerTexts?.size || headerFooter.footerTexts?.size)) {
    lines = lines.filter((line) => {
      const raw = line.tokens.map((t) => t.text).join('').replace(/\s+/g, ' ').trim();
      const sig = raw
        .replace(/\bpage\s+\d+(?:\s*(?:of|\/)\s*\d+)?\b/gi, 'page #')
        .toLowerCase();
      if (line.y >= pageHeight * 0.9 && headerFooter.headerTexts.has(sig)) return false;
      if (line.y <= pageHeight * 0.1 && headerFooter.footerTexts.has(sig)) return false;
      return true;
    });
  }

  const bodyTokens = lines.flatMap((l) => l.tokens);
  if (!bodyTokens.length) {
    return {
      margins: { top: 720, bottom: 720, left: 720, right: 720, header: 360, footer: 360 },
      bodySize,
      fonts,
      blocks: [],
    };
  }

  const minX = Math.max(18, Math.min(96, Math.min(...bodyTokens.map((t) => t.x))));
  const maxX = Math.max(...bodyTokens.map((t) => t.endX));
  const rightGap = Math.max(18, Math.min(96, pageWidth - maxX));
  const topY = Math.max(...bodyTokens.map((t) => t.y + t.size));
  const botY = Math.min(...bodyTokens.map((t) => t.y));
  const marginTopPt = Math.max(24, Math.min(84, pageHeight - topY));
  const marginBotPt = Math.max(24, Math.min(84, botY));

  const enrichedLines = lines.map((line) => ({
    ...line,
    cells: splitLineIntoCells(line),
    startX: line.tokens[0].x,
    endX: line.tokens[line.tokens.length - 1].endX,
  }));

  const blocks = [];
  let i = 0;
  while (i < enrichedLines.length) {
    const line = enrichedLines[i];
    if (line.cells.length >= 2) {
      const tableRows = [line];
      let j = i + 1;
      while (j < enrichedLines.length && enrichedLines[j].cells.length >= 2) {
        const gap = tableRows[tableRows.length - 1].y - enrichedLines[j].y;
        if (gap > Math.max(bodySize * 3.5, 42)) break;
        tableRows.push(enrichedLines[j]);
        j += 1;
      }
      // Standalone left/right pairs (e.g. "Left aligned" ... "Right aligned", resume dates, invoice totals)
      // MUST NOT be misclassified as a table — emit as a splitPair paragraph using a right-aligned tab stop!
      const isSplitPair = tableRows.length === 1 && line.cells.length === 2 &&
        (line.cells[1].x - line.cells[0].endX) >= Math.max(40, pageWidth * 0.12);
      if (isSplitPair) {
        const prevY = i > 0 ? enrichedLines[i - 1].y : null;
        const spaceBefore = prevY != null ? Math.max(0, Math.min(360, Math.round((prevY - line.y - bodySize) * 14))) : 0;
        blocks.push({
          type: 'splitPair',
          spaceBefore,
          size: line.size,
          startX: line.cells[0].x,
          endX: line.cells[1].endX,
          lastY: line.y,
          leftRuns: tokensToRuns(line.cells[0].tokens),
          rightRuns: tokensToRuns(line.cells[1].tokens),
          runs: [...tokensToRuns(line.cells[0].tokens), { text: '\t', bold: false, italic: false, size: line.size }, ...tokensToRuns(line.cells[1].tokens)],
        });
        i = j;
        continue;
      }
      if (tableRows.length >= 2 || line.cells.length >= 3) {
        const cols = clusterColumns(tableRows);
        if (cols.length >= 2) {
          const prevY = i > 0 ? enrichedLines[i - 1].y : null;
          const spaceBefore = prevY != null ? Math.max(0, Math.min(360, Math.round((prevY - line.y - bodySize) * 14))) : 0;
          const tableTopTopDown = pageHeight - (tableRows[0].y + tableRows[0].size);
          const tableBotTopDown = pageHeight - (tableRows[tableRows.length - 1].y - 4);
          // Only draw visible table grid borders when REAL PDF stroked lines exist nearby
          // (or when vectorData was not supplied, preserving unit-test compatibility).
          let hasGridLines = !vectorData;
          if (vectorData) {
            const hHits = (vectorData.hLines || []).filter((hl) => hl.y >= tableTopTopDown - 18 && hl.y <= tableBotTopDown + 18 && hl.w >= 40).length;
            const vHits = (vectorData.vLines || []).filter((vl) => vl.y + vl.h >= tableTopTopDown - 12 && vl.y <= tableBotTopDown + 12 && vl.h >= 14).length;
            const boxHits = (vectorData.rects || []).filter((r) => r.stroke && !r.isPageBorder && r.y <= tableTopTopDown + 10 && r.y + r.h >= tableBotTopDown - 10 && r.w >= 80).length;
            hasGridLines = (hHits >= 2 && vHits >= 2) || boxHits >= 1 && (hHits >= 2 || vHits >= 2);
          }
          blocks.push({
            type: 'table',
            borderless: !hasGridLines,
            topY: tableRows[0].y,
            bottomY: tableRows[tableRows.length - 1].y,
            spaceBefore,
            columns: cols,
            rows: tableRows.map((row) => {
              const grid = cols.map(() => []);
              for (const cell of row.cells) {
                let best = 0;
                let bestDist = Infinity;
                for (let c = 0; c < cols.length; c++) {
                  const d = Math.abs(cols[c].x - cell.x);
                  if (d < bestDist) {
                    bestDist = d;
                    best = c;
                  }
                }
                if (grid[best].length) grid[best].push({ text: ' ', bold: false, italic: false, size: cell.size });
                grid[best].push(...cell.tokens);
              }
              return grid.map((cellTokens) => tokensToRuns(cellTokens));
            }),
          });
          i = j;
          continue;
        }
      }
    }

    const rawText = cellText({ tokens: line.tokens });
    const runs = tokensToRuns(line.tokens);
    const align = detectAlignment(line.startX, line.endX, minX, rightGap, pageWidth);
    const isHeading = line.size >= bodySize * 1.22 && rawText.length <= 160;
    const bulletMatch = rawText.match(BULLET_RE);
    const numberMatch = !bulletMatch ? rawText.match(NUMBERED_RE) : null;
    const prevLine = i > 0 ? enrichedLines[i - 1] : null;
    const vGap = prevLine ? prevLine.y - line.y : 0;
    const spaceBefore = prevLine ? Math.max(0, Math.min(360, Math.round((vGap - line.size * 1.25) * 16))) : 0;

    const prevBlock = blocks[blocks.length - 1];
    const canMerge =
      !isHeading &&
      !bulletMatch &&
      !numberMatch &&
      prevBlock &&
      prevBlock.type === 'paragraph' &&
      prevBlock.align === align &&
      prevBlock.lastY - line.y > 0 &&
      prevBlock.lastY - line.y <= Math.max(prevBlock.size, line.size) * 1.65 &&
      Math.abs(prevBlock.size - line.size) <= 1.2 &&
      Math.abs(prevBlock.startX - line.startX) <= 12 &&
      prevBlock.endX >= pageWidth - rightGap - Math.max(72, (pageWidth - minX - rightGap) * 0.25);

    if (canMerge) {
      prevBlock.runs.push({ text: ' ', bold: false, italic: false, size: line.size });
      prevBlock.runs.push(...runs);
      prevBlock.lastY = line.y;
      prevBlock.endX = Math.max(prevBlock.endX, line.endX);
    } else if (isHeading) {
      const level = line.size >= bodySize * 1.65 ? 1 : line.size >= bodySize * 1.38 ? 2 : 3;
      blocks.push({
        type: 'heading',
        level,
        align,
        size: line.size,
        spaceBefore,
        runs,
        lastY: line.y,
        startX: line.startX,
        endX: line.endX,
      });
    } else if (bulletMatch || numberMatch) {
      const cleaned = bulletMatch ? bulletMatch[1] : numberMatch[2];
      const prefix = numberMatch ? `${numberMatch[1]} ` : '• ';
      blocks.push({
        type: 'list',
        ordered: Boolean(numberMatch),
        prefix,
        align: 'left',
        size: line.size,
        spaceBefore: Math.min(spaceBefore, 80),
        runs: [{ text: cleaned, bold: runs[0]?.bold || false, italic: runs[0]?.italic || false, font: runs[0]?.font, size: line.size, color: runs[0]?.color }],
        lastY: line.y,
        startX: line.startX,
        endX: line.endX,
      });
    } else {
      blocks.push({
        type: 'paragraph',
        align,
        size: line.size,
        spaceBefore,
        runs,
        lastY: line.y,
        startX: line.startX,
        endX: line.endX,
      });
    }

    i += 1;
  }

  // Attach matching vector box borders (e.g. rounded subject title box) & highlight fills
  // (e.g. yellow VISION / MISSION headings) from PDF vector graphics onto analyzed blocks.
  if (vectorData?.rects?.length) {
    for (const block of blocks) {
      if (block.type === 'table' || block.lastY == null || block.startX == null) continue;
      const cx = ((block.startX || 0) + (block.endX || block.startX + 40)) / 2;
      const cy = pageHeight - block.lastY - (block.size || bodySize) * 0.4;
      for (const r of vectorData.rects) {
        if (r.isPageBorder || r.w > pageWidth * 0.92 && r.h > pageHeight * 0.92) continue;
        const inside = cx >= r.x - 4 && cx <= r.x + r.w + 4 && cy >= r.y - 4 && cy <= r.y + r.h + 4;
        if (!inside) continue;
        if (r.fill && r.fill !== 'FFFFFF' && !block.shadingFill && r.h <= (block.size || bodySize) * 3.5) {
          block.shadingFill = r.fill;
        }
        if (r.stroke && !block.boxBorder && r.w >= 40 && r.h >= 12 && r.h <= pageHeight * 0.4) {
          block.boxBorder = { color: r.stroke, width: r.strokeWidth || 1, x: r.x, y: r.y, w: r.w, h: r.h, rounded: Boolean(r.rounded) };
        }
      }
    }
  }

  return {
    margins: {
      top: Math.round(marginTopPt * 20),
      bottom: Math.round(marginBotPt * 20),
      left: Math.round(minX * 20),
      right: Math.round(rightGap * 20),
      header: 360,
      footer: 360,
    },
    bodySize,
    fonts,
    blocks,
    pageBorder: vectorData?.pageBorder || null,
  };
}

/** Build docx Section children from an analyzed PDF page (plus optional extracted images). */
export function buildStructuredDocxChildren(analysis, docxLib, contentWidthTwips, pageImages = []) {
  const {
    Paragraph,
    TextRun,
    ImageRun,
    HeadingLevel,
    AlignmentType,
    Table,
    TableRow,
    TableCell,
    WidthType,
    BorderStyle,
  } = docxLib;

  const mapAlign = (a) => (
    a === 'center' ? AlignmentType.CENTER
      : a === 'right' ? AlignmentType.RIGHT
        : AlignmentType.LEFT
  );

  const toTextRun = (run, forceBold = false) => new TextRun({
    text: run.text,
    size: Math.max(12, Math.round((run.size || analysis.bodySize || 11) * 2)),
    font: run.font || undefined,
    bold: forceBold || Boolean(run.bold),
    italics: Boolean(run.italic),
    color: run.color || undefined,
  });

  const children = [];
  for (const block of analysis.blocks) {
    if (block.type === 'heading') {
      const heading = block.level === 1
        ? HeadingLevel.HEADING_1
        : block.level === 2
          ? HeadingLevel.HEADING_2
          : HeadingLevel.HEADING_3;
      children.push(new Paragraph({
        heading,
        alignment: mapAlign(block.align),
        spacing: { before: Math.max(120, block.spaceBefore || 0), after: 80 },
        children: block.runs.map((r) => toTextRun(r, true)),
      }));
    } else if (block.type === 'list') {
      children.push(new Paragraph({
        alignment: AlignmentType.LEFT,
        indent: { left: 360, hanging: 180 },
        spacing: { before: Math.max(20, block.spaceBefore || 0), after: 60 },
        children: [
          new TextRun({ text: block.prefix, size: Math.max(12, Math.round((block.size || 11) * 2)), bold: false }),
          ...block.runs.map((r) => toTextRun(r)),
        ],
      }));
    } else if (block.type === 'splitPair') {
      const TabStopType = docxLib.TabStopType;
      children.push(new Paragraph({
        alignment: AlignmentType.LEFT,
        tabStops: TabStopType ? [{ type: TabStopType.RIGHT, position: contentWidthTwips }] : undefined,
        spacing: { before: Math.max(0, block.spaceBefore || 0), after: 60 },
        children: [
          ...block.leftRuns.map((r) => toTextRun(r)),
          new TextRun({ text: '\t', size: Math.max(12, Math.round((block.size || 11) * 2)) }),
          ...block.rightRuns.map((r) => toTextRun(r)),
        ],
      }));
    } else if (block.type === 'table') {
      const colCount = block.columns.length;
      const totalSpan = Math.max(
        1,
        (block.columns[colCount - 1].maxEnd || 500) - (block.columns[0].x || 0),
      );
      const colWidths = block.columns.map((col, idx) => {
        const nextStart = idx < colCount - 1 ? block.columns[idx + 1].x : Math.max(col.maxEnd, col.x + 60);
        const raw = Math.max(30, nextStart - col.x);
        return Math.max(600, Math.round((raw / totalSpan) * contentWidthTwips));
      });
      const noBorder = { style: BorderStyle.NONE, size: 0, color: 'auto' };
      const lightBorder = { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB' };
      const borderSet = block.borderless
        ? { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder }
        : { top: lightBorder, bottom: lightBorder, left: lightBorder, right: lightBorder };
      children.push(new Table({
        width: { size: contentWidthTwips, type: WidthType.DXA },
        columnWidths: colWidths,
        rows: block.rows.map((cells, rIdx) => new TableRow({
          tableHeader: !block.borderless && rIdx === 0,
          children: cells.map((cellRuns, cIdx) => new TableCell({
            width: { size: colWidths[cIdx], type: WidthType.DXA },
            borders: borderSet,
            margins: { top: block.borderless ? 20 : 80, bottom: block.borderless ? 20 : 80, left: block.borderless ? 0 : 100, right: block.borderless ? 0 : 100 },
            children: [new Paragraph({
              alignment: block.borderless && cIdx === cells.length - 1 ? AlignmentType.RIGHT : AlignmentType.LEFT,
              spacing: { before: 0, after: 0 },
              children: cellRuns.length
                ? cellRuns.map((r) => toTextRun(r))
                : [new TextRun({ text: '' })],
            })],
          })),
        })),
      }));
      children.push(new Paragraph({ spacing: { before: 60, after: 60 }, children: [] }));
    } else {
      children.push(new Paragraph({
        alignment: mapAlign(block.align),
        spacing: {
          before: Math.max(0, block.spaceBefore || 0),
          after: 80,
          line: Math.round(1.25 * 240),
        },
        children: block.runs.map((r) => toTextRun(r)),
      }));
    }
  }

  // Append individual extracted images (never full-page screenshots).
  const maxImgWidthPx = Math.max(120, Math.round((contentWidthTwips / 20) * 1.333));
  for (const img of pageImages) {
    if (!img?.bytes?.length || !img.width || !img.height) continue;
    const scale = Math.min(1, maxImgWidthPx / img.width, 480 / img.height);
    children.push(new Paragraph({
      spacing: { before: 80, after: 80 },
      alignment: AlignmentType.CENTER,
      children: [
        new ImageRun({
          type: 'png',
          data: img.bytes,
          transformation: {
            width: Math.max(16, Math.round(img.width * scale)),
            height: Math.max(16, Math.round(img.height * scale)),
          },
        }),
      ],
    }));
  }

  return children;
}

/**
 * Build positioned editable DOCX children for "Preserve Original Layout" mode.
 * Shares the exact same analyzed model as Editable Word so tables, images,
 * fonts (<w:rFonts>), sizes (<w:sz>), and colors (<w:color>) are NEVER lost.
 */
export function buildPositionedLayoutDocxChildren(analysis, docxLib, contentWidthTwips, pageHeightPt = 841.89, pageImages = []) {
  const {
    Paragraph,
    TextRun,
    ImageRun,
    AlignmentType,
    FrameAnchorType,
    FrameWrap,
    Table,
    TableRow,
    TableCell,
    WidthType,
    BorderStyle,
  } = docxLib;

  const toTextRun = (run, forceBold = false) => new TextRun({
    text: run.text,
    size: Math.max(12, Math.round((run.size || analysis.bodySize || 11) * 2)),
    font: run.font || undefined,
    bold: forceBold || Boolean(run.bold),
    italics: Boolean(run.italic),
    color: run.color || undefined,
  });

  const children = [];
  for (const block of analysis.blocks) {
    if (block.type === 'splitPair') {
      const TabStopType = docxLib.TabStopType;
      children.push(new Paragraph({
        alignment: AlignmentType.LEFT,
        tabStops: TabStopType ? [{ type: TabStopType.RIGHT, position: contentWidthTwips }] : undefined,
        spacing: { before: Math.max(0, block.spaceBefore || 0), after: 60 },
        children: [
          ...block.leftRuns.map((r) => toTextRun(r)),
          new TextRun({ text: '\t', size: Math.max(12, Math.round((block.size || 11) * 2)) }),
          ...block.rightRuns.map((r) => toTextRun(r)),
        ],
      }));
    } else if (block.type === 'table') {
      const colCount = block.columns.length;
      const totalSpan = Math.max(1, (block.columns[colCount - 1].maxEnd || 500) - (block.columns[0].x || 0));
      const colWidths = block.columns.map((col, idx) => {
        const nextStart = idx < colCount - 1 ? block.columns[idx + 1].x : Math.max(col.maxEnd, col.x + 60);
        return Math.max(600, Math.round((Math.max(30, nextStart - col.x) / totalSpan) * contentWidthTwips));
      });
      const noBorder = { style: BorderStyle.NONE, size: 0, color: 'auto' };
      const lightBorder = { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB' };
      const borderSet = block.borderless
        ? { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder }
        : { top: lightBorder, bottom: lightBorder, left: lightBorder, right: lightBorder };
      children.push(new Table({
        width: { size: contentWidthTwips, type: WidthType.DXA },
        columnWidths: colWidths,
        rows: block.rows.map((cells, rIdx) => new TableRow({
          tableHeader: !block.borderless && rIdx === 0,
          children: cells.map((cellRuns, cIdx) => new TableCell({
            width: { size: colWidths[cIdx], type: WidthType.DXA },
            borders: borderSet,
            margins: { top: block.borderless ? 20 : 80, bottom: block.borderless ? 20 : 80, left: block.borderless ? 0 : 100, right: block.borderless ? 0 : 100 },
            children: [new Paragraph({
              alignment: block.borderless && cIdx === cells.length - 1 ? AlignmentType.RIGHT : AlignmentType.LEFT,
              spacing: { before: 0, after: 0 },
              children: cellRuns.length ? cellRuns.map((r) => toTextRun(r)) : [new TextRun({ text: '' })],
            })],
          })),
        })),
      }));
      children.push(new Paragraph({ spacing: { before: 40, after: 40 }, children: [] }));
    } else if (block.startX != null && block.lastY != null) {
      const sz = block.size || 11;
      const box = block.boxBorder;
      const rawLeftPt = box ? box.x : block.startX;
      const rawWidthPt = box
        ? box.w
        : Math.max(48, (block.endX || block.startX + 120) - block.startX + Math.max(24, sz * 2.4));
      const maxWidthPt = Math.max(60, (contentWidthTwips / 20) + 96 - rawLeftPt);
      const boxW = Math.min(rawWidthPt, Math.max(rawWidthPt, Math.min(rawWidthPt, maxWidthPt)));
      const topPt = box ? Math.max(0, box.y) : Math.max(0, pageHeightPt - block.lastY - sz);
      const boxHPt = box ? Math.max(sz * 1.5, box.h) : Math.max(sz * 1.6, sz * 1.9);
      const alignMap = AlignmentType
        ? { center: AlignmentType.CENTER, right: AlignmentType.RIGHT, justify: AlignmentType.JUSTIFIED, left: AlignmentType.LEFT }
        : {};
      const borderSpec = box
        ? { style: BorderStyle.SINGLE, size: Math.max(6, Math.round((box.width || 1) * 8)), color: box.color || '111827', space: 6 }
        : undefined;
      children.push(new Paragraph({
        alignment: box ? AlignmentType.CENTER : (alignMap[block.align] || AlignmentType.LEFT),
        spacing: { before: 0, after: 0, line: Math.round(sz * 24) },
        shading: block.shadingFill && docxLib.ShadingType
          ? { fill: block.shadingFill, type: docxLib.ShadingType.CLEAR }
          : undefined,
        border: borderSpec
          ? { top: borderSpec, bottom: borderSpec, left: borderSpec, right: borderSpec }
          : undefined,
        frame: {
          type: 'absolute',
          position: { x: Math.max(0, Math.round(rawLeftPt * 20)), y: Math.round(topPt * 20) },
          width: Math.round(boxW * 20),
          height: Math.round(boxHPt * 20),
          anchor: { horizontal: FrameAnchorType.PAGE, vertical: FrameAnchorType.PAGE },
          wrap: FrameWrap.NONE,
          space: { horizontal: 0, vertical: 0 },
        },
        children: block.runs.map((r) => toTextRun(r, block.type === 'heading')),
      }));
    } else {
      children.push(new Paragraph({
        spacing: { before: 0, after: 60 },
        children: block.runs.map((r) => toTextRun(r, block.type === 'heading')),
      }));
    }
  }

  const maxImgWidthPx = Math.max(120, Math.round((contentWidthTwips / 20) * 1.333));
  for (const img of pageImages) {
    if (!img?.bytes?.length || !img.width || !img.height) continue;
    const hasExactBox = Number.isFinite(img.x) && Number.isFinite(img.y) && img.drawWidth > 0 && img.drawHeight > 0;
    if (hasExactBox && docxLib.HorizontalPositionRelativeFrom && docxLib.VerticalPositionRelativeFrom && docxLib.TextWrappingType) {
      const wPx = Math.max(12, Math.round(img.drawWidth * (96 / 72)));
      const hPx = Math.max(12, Math.round(img.drawHeight * (96 / 72)));
      children.push(new Paragraph({
        spacing: { before: 0, after: 0 },
        children: [new ImageRun({
          type: 'png',
          data: img.bytes,
          transformation: { width: wPx, height: hPx },
          floating: {
            horizontalPosition: {
              relative: docxLib.HorizontalPositionRelativeFrom.PAGE,
              offset: Math.max(0, Math.round(img.x * 12700)),
            },
            verticalPosition: {
              relative: docxLib.VerticalPositionRelativeFrom.PAGE,
              offset: Math.max(0, Math.round(img.y * 12700)),
            },
            wrap: { type: docxLib.TextWrappingType.NONE },
            behindDocument: false,
            allowOverlap: true,
          },
        })],
      }));
    } else {
      const scale = Math.min(1, maxImgWidthPx / img.width, 480 / img.height);
      children.push(new Paragraph({
        spacing: { before: 80, after: 80 },
        alignment: AlignmentType.CENTER,
        children: [new ImageRun({
          type: 'png',
          data: img.bytes,
          transformation: { width: Math.max(16, Math.round(img.width * scale)), height: Math.max(16, Math.round(img.height * scale)) },
        })],
      }));
    }
  }

  return children;
}

/**
 * Validate a generated DOCX ZIP archive structurally.
 * Throws or returns { valid: false, errors } if Open XML structure is missing
 * or if a source PDF with selectable text produced an image-only DOCX.
 */
export async function validateGeneratedDocx(blobOrBuffer, { expectText = false, minTextLength = 1 } = {}) {
  const data = blobOrBuffer instanceof Blob ? await blobOrBuffer.arrayBuffer() : blobOrBuffer;
  const zip = await JSZip.loadAsync(data);
  const errors = [];

  for (const required of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/_rels/document.xml.rels']) {
    if (!zip.file(required)) errors.push(`Missing required Open XML part: ${required}`);
  }

  const xml = (await zip.file('word/document.xml')?.async('string')) || '';
  const paragraphs = (xml.match(/<w:p\b/g) || []).length;
  const runs = (xml.match(/<w:r\b/g) || []).length;
  const textNodes = (xml.match(/<w:t\b/g) || []).length;
  const tables = (xml.match(/<w:tbl\b/g) || []).length;
  const fontRefs = (xml.match(/<w:rFonts\b/g) || []).length;
  const sizeRefs = (xml.match(/<w:sz\b/g) || []).length;
  const mediaFiles = Object.keys(zip.files).filter((k) => /^word\/media\//.test(k));
  const plainText = xml.replace(/<[^>]+>/g, '').trim();

  if (expectText && plainText.length < minTextLength) {
    errors.push('Source PDF contains selectable text, but the generated DOCX has no editable text.');
  }
  if (expectText && textNodes === 0 && mediaFiles.length > 0) {
    errors.push('Image-only DOCX output rejected for a digital PDF source.');
  }

  return {
    valid: errors.length === 0,
    errors,
    stats: {
      paragraphs,
      runs,
      textNodes,
      tables,
      fontRefs,
      sizeRefs,
      mediaCount: mediaFiles.length,
      textLength: plainText.length,
      hasHeaders: Object.keys(zip.files).some((k) => /^word\/header\d+\.xml$/.test(k)),
      hasFooters: Object.keys(zip.files).some((k) => /^word\/footer\d+\.xml$/.test(k)),
    },
  };
}
