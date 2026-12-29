// Genuine vector Unicode PDF generator built on the centralized embeddedPdfEngine.
// Embeds real SIL-OFL TrueType font binaries (/FontFile2 + /ToUnicode CMap) for
// English, Tamil, mixed scripts, and currency/math symbols (₹ € £ ° ± × ÷ %).
// ZERO StandardFonts, ZERO canvas screenshots!

import { createEmbeddedPdfDoc, parseColorRgb } from './embeddedPdfEngine.js';

const PAGE_PRESETS = {
  a4: [595.28, 841.89],
  a3: [841.89, 1190.55],
  letter: [612, 792],
  legal: [612, 1008],
};

export const UNSUPPORTED_VECTOR_SCRIPT_RE = /[\u0600-\u06FF\u0900-\u097F\u0980-\u09FF\u0C00-\u0C7F\u0C80-\u0CFF\u0D00-\u0D7F\u4E00-\u9FFF\u{1F300}-\u{1FAFF}]/u;

export { splitScriptRuns } from './embeddedPdfEngine.js';

async function wrapMixedParagraph(engine, paragraph, maxWidth, sizePt, fontFamily, bold, italic) {
  const text = String(paragraph || '');
  if (!text) return [''];
  const tokens = text.split(/(\s+)/);
  const lines = [];
  let current = '';
  for (const token of tokens) {
    const candidate = current + token;
    if (!current || (await engine.measureMixed(candidate, fontFamily, bold, italic, sizePt)) <= maxWidth) {
      current = candidate;
    } else {
      if (current.trimEnd()) lines.push(current.trimEnd());
      const trimmed = token.trimStart();
      if ((await engine.measureMixed(trimmed, fontFamily, bold, italic, sizePt)) > maxWidth && trimmed.length > 1) {
        let chunk = '';
        for (const ch of trimmed) {
          if (!chunk || (await engine.measureMixed(chunk + ch, fontFamily, bold, italic, sizePt)) <= maxWidth) {
            chunk += ch;
          } else {
            lines.push(chunk);
            chunk = ch;
          }
        }
        current = chunk;
      } else {
        current = trimmed;
      }
    }
  }
  if (current || !lines.length) lines.push(current.trimEnd());
  return lines;
}

export async function vectorUnicodeTextToPdf(options = {}) {
  const {
    title = 'Untitled',
    body = '',
    fontFamily = 'Liberation Sans',
    fontSize = 12,
    bold = false,
    italic = false,
    textColor = '#1e1e22',
    backgroundColor = '#ffffff',
    pageSize = 'a4',
    margin = 56,
    lineSpacing = 1.45,
    pageNumbers = false,
    align = 'left',
    fontMode = 'compatible',
    fontLoader = null,
  } = options;

  const [pageWidth, pageHeight] = PAGE_PRESETS[pageSize] || PAGE_PRESETS.a4;
  const engine = await createEmbeddedPdfDoc({
    widthPt: pageWidth,
    heightPt: pageHeight,
    fontMode,
    fontLoader,
    title: title || 'Untitled',
  });

  const pad = typeof margin === 'number' ? margin : 56;
  const maxWidth = Math.max(60, pageWidth - pad * 2);
  const size = Math.max(8, Math.min(36, Number(fontSize) || 12));
  const titleSize = Math.round(size * 1.6);
  const step = size * Math.max(1.15, Math.min(2.5, Number(lineSpacing) || 1.45));
  const rgbColor = parseColorRgb(textColor, [30, 30, 34]);
  const bgNorm = String(backgroundColor || '#ffffff').toLowerCase();
  const hasBg = bgNorm !== '#ffffff' && bgNorm !== '#fff';

  const paintBg = () => {
    if (hasBg) {
      engine.drawRect({ x: 0, y: 0, width: pageWidth, height: pageHeight, fill: parseColorRgb(backgroundColor, [255, 255, 255]) });
    }
  };

  paintBg();
  let cursor = pad + titleSize;

  const drawAlignedLine = async (line, y, sz, isBold, isItalic) => {
    const lw = await engine.measureMixed(line, fontFamily, isBold, isItalic, sz);
    let x = pad;
    if (align === 'center') x = pad + Math.max(0, (maxWidth - lw) / 2);
    else if (align === 'right') x = pad + Math.max(0, maxWidth - lw);
    await engine.drawText(line, { x, y, size: sz, fontFamily, bold: isBold, italic: isItalic, color: rgbColor });
  };

  if (title && String(title).trim()) {
    const titleLines = await wrapMixedParagraph(engine, title, maxWidth, titleSize, fontFamily, true, italic);
    for (const line of titleLines) {
      if (cursor > pageHeight - pad) {
        engine.addPage(pageWidth, pageHeight);
        paintBg();
        cursor = pad + titleSize;
      }
      await drawAlignedLine(line, cursor, titleSize, true, italic);
      cursor += titleSize * 1.3;
    }
    cursor += size * 0.65;
  }

  const paragraphs = String(body || '').replace(/\r/g, '').split('\n');
  for (const paragraph of paragraphs) {
    if (!paragraph.length) {
      cursor += step * 0.65;
      if (cursor > pageHeight - pad) {
        engine.addPage(pageWidth, pageHeight);
        paintBg();
        cursor = pad + size;
      }
      continue;
    }
    const lines = await wrapMixedParagraph(engine, paragraph, maxWidth, size, fontFamily, bold, italic);
    for (const line of lines) {
      if (cursor > pageHeight - pad) {
        engine.addPage(pageWidth, pageHeight);
        paintBg();
        cursor = pad + size;
      }
      await drawAlignedLine(line, cursor, size, bold, italic);
      cursor += step;
    }
  }

  if (pageNumbers) {
    const total = engine.doc.getNumberOfPages();
    for (let i = 1; i <= total; i++) {
      engine.doc.setPage(i);
      const label = `${i} / ${total}`;
      const lw = await engine.measureMixed(label, fontFamily, false, false, 10);
      await engine.drawText(label, {
        x: (pageWidth - lw) / 2,
        y: pageHeight - pad / 2,
        size: 10,
        fontFamily,
        color: [107, 114, 128],
      });
    }
  }

  const saved = await engine.save();
  saved.blob.__fontReport = saved.fontReport;
  return saved.blob;
}
