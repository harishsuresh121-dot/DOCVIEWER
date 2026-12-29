// Independent output inspection for honest post-conversion validation.
// All measurements come from actually reading the produced files (never estimated).
import * as pdfjs from 'pdfjs-dist';
import JSZip from 'jszip';

const OPS = pdfjs.OPS || {};

export function countClippedTextItems(items = [], width = 0, height = 0, tolerance = 2) {
  let clipped = 0;
  const sample = [];
  for (const item of items) {
    if (!item || typeof item.str !== 'string' || !item.str.trim()) continue;
    const tr = Array.isArray(item.transform) ? item.transform : null;
    if (!tr || tr.length < 6) continue;
    const x = Number(tr[4]);
    const y = Number(tr[5]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x < -tolerance || y < -tolerance || x > width + tolerance || y > height + tolerance) {
      clipped += 1;
      if (sample.length < 3) sample.push(item.str.slice(0, 40));
    }
  }
  return { clipped, sample };
}

export function summarizePdfPages(pageTexts = [], options = {}) {
  const pages = pageTexts.map((p) => String(p?.text || p || '').trim());
  const blankPages = pages.reduce((n, text) => n + (text ? 0 : 1), 0);
  return {
    totalPages: options.totalPages ?? pages.length,
    inspectedPages: pages.length,
    text: pages.join('\n'),
    blankPages,
    imageCount: pageTexts.reduce((n, p) => n + (p?.imageCount || 0), 0),
    clippedItems: pageTexts.reduce((n, p) => n + (p?.clipped || 0), 0),
    truncated: options.totalPages != null ? options.totalPages > pages.length : false,
  };
}

/**
 * Inspect a PDF blob via an injected openPdf (pdfRender.openPdf) to avoid worker setup here.
 * Samples at most `maxPages` pages to keep validation bounded on very large files.
 */
export async function inspectPdfBlob(blob, openPdf, { maxPages = 40 } = {}) {
  const doc = await openPdf(blob);
  try {
    const totalPages = doc.numPages || 0;
    const pagesToInspect = Math.min(totalPages, maxPages);
    const pageFacts = [];
    for (let n = 1; n <= pagesToInspect; n += 1) {
      const page = await doc.getPage(n);
      try {
        const viewport = page.getViewport({ scale: 1 });
        const content = await page.getTextContent();
        const items = content.items || [];
        const text = items.map((it) => (typeof it.str === 'string' ? it.str : '')).join(' ').replace(/\s+/g, ' ').trim();
        let imageCount = 0;
        try {
          const ops = await page.getOperatorList();
          const fns = ops.fnArray || [];
          const imageOps = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintImageXObjectRepeat].filter((v) => v != null));
          for (const fn of fns) if (imageOps.has(fn)) imageCount += 1;
        } catch { /* operator list optional */ }
        const clipping = countClippedTextItems(items, viewport.width, viewport.height);
        pageFacts.push({ text, imageCount, clipped: clipping.clipped });
      } finally {
        try { page.cleanup(); } catch { /* noop */ }
      }
    }
    const summary = summarizePdfPages(pageFacts, { totalPages });
    return summary;
  } finally {
    try { await doc.destroy(); } catch { /* noop */ }
  }
}

function decodeXmlEntities(text = '') {
  return String(text)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)));
}

export function extractTextFromOoxmlXml(xml = '') {
  // Extract visible <w:t>/<a:t> runs while keeping paragraph/line boundaries.
  return decodeXmlEntities(
    String(xml)
      .replace(/<w:tab\b[^>]*\/>/g, '\t')
      .replace(/<w:br\b[^>]*\/>/g, '\n')
      .replace(/<\/w:p>/g, '\n')
      .replace(/<\/a:p>/g, '\n')
      .replace(/<[^>]+>/g, ' '),
  ).replace(/[ \t]+/g, ' ').replace(/\n\s+/g, '\n').trim();
}

export async function extractTextFromOutput(blob, ext = '') {
  const clean = String(ext).toLowerCase();
  if (clean === 'txt' || clean === 'md' || clean === 'csv') {
    return { text: await blob.text(), pages: null };
  }
  if (clean === 'docx') {
    try {
      const zip = await JSZip.loadAsync(await blob.arrayBuffer());
      const file = zip.file('word/document.xml');
      return { text: file ? extractTextFromOoxmlXml(await file.async('string')) : '', pages: null };
    } catch { return { text: '', pages: null }; }
  }
  if (clean === 'pptx') {
    try {
      const zip = await JSZip.loadAsync(await blob.arrayBuffer());
      const names = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/i.test(n)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      let text = '';
      for (const name of names) text += `${extractTextFromOoxmlXml(await zip.file(name).async('string'))}\n`;
      return { text, pages: names.length };
    } catch { return { text: '', pages: null }; }
  }
  if (clean === 'xlsx') {
    try {
      const zip = await JSZip.loadAsync(await blob.arrayBuffer());
      const shared = zip.file('xl/sharedStrings.xml');
      let text = shared ? extractTextFromOoxmlXml(await shared.async('string')) : '';
      const sheets = Object.keys(zip.files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(n));
      for (const name of sheets) text += ` ${extractTextFromOoxmlXml(await zip.file(name).async('string'))}`;
      return { text, pages: sheets.length };
    } catch { return { text: '', pages: null }; }
  }
  return { text: '', pages: null };
}
