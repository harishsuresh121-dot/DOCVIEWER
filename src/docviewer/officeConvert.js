import { PDFDocument } from 'pdf-lib';
import JSZip from 'jszip';
import { safeParseXml, sanitizeZipInPlace } from './xmlSanitize.js';
import { pdfBlob, validateMagicBytes } from './pdfOperations';
import { applyWordLayout, extractDocxPageSpecs } from './wordLayout';
import { planDocPages } from './docPagination';
import { analyzeOfficeFonts, formatFontStack } from './fontEngine';
import { getPref } from './prefs';
import { convertDocxToVectorPdf } from './docxToVectorPdf';
import { convertPptxToVectorPdf } from './pptxToVectorPdf';

const nextFrame = (win) => new Promise((r) => win.requestAnimationFrame(() => win.requestAnimationFrame(r)));

async function canvasPngBytes(canvas) {
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((value) => (value ? resolve(value) : reject(new Error('Image capture failed.'))), 'image/png');
  });
  return blob.arrayBuffer();
}

async function waitForImages(root) {
  await Promise.all([...root.querySelectorAll('img')].map(async (image) => {
    if (typeof image.decode === 'function') await image.decode();
    else if (!image.complete) {
      await new Promise((resolve, reject) => {
        image.addEventListener('load', resolve, { once: true });
        image.addEventListener('error', () => reject(new Error('A document image could not be loaded.')), { once: true });
      });
    }
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('A document image could not be loaded.');
  }));
}

async function capturePage(html2canvas, out, page, target, width, naturalHeight, height) {
  const captureHeight = Math.min(height, naturalHeight);
  const scale = Math.min(2.5, 2400 / Math.max(width, 1), Math.sqrt(10000000 / Math.max(width * captureHeight, 1)));
  if (height <= naturalHeight + 1) {
    const capture = await html2canvas(page, {
      backgroundColor: '#ffffff',
      scale,
      logging: false,
      useCORS: false,
      allowTaint: false,
    });
    const pngBytes = await canvasPngBytes(capture);
    const image = await out.embedPng(pngBytes);
    const pw = width * 0.75;
    const ph = naturalHeight * 0.75;
    out.addPage([pw, ph]).drawImage(image, { x: 0, y: 0, width: pw, height: ph });
    capture.width = capture.height = 0;
    return;
  }
  for (let y = 0; y < height - 1; y += naturalHeight) {
    const capture = await html2canvas(page, {
      backgroundColor: '#ffffff',
      scale,
      logging: false,
      useCORS: false,
      allowTaint: false,
      width,
      height: Math.min(naturalHeight, height - y),
      y,
      windowWidth: Math.max(1200, Math.ceil(width)),
      windowHeight: Math.max(1600, Math.ceil(height)),
      scrollX: 0,
      scrollY: 0,
    });
    const pngBytes = await canvasPngBytes(capture);
    const image = await out.embedPng(pngBytes);
    const p = out.addPage([width * 0.75, naturalHeight * 0.75]);
    p.drawImage(image, { x: 0, y: (naturalHeight - capture.height / scale) * 0.75, width: width * 0.75, height: (capture.height / scale) * 0.75 });
    capture.width = capture.height = 0;
  }
}

async function legacyPptToPdf(file, progress) {
  const { extractLegacyPpt } = await import('./legacyOffice');
  const { slides } = await extractLegacyPpt(file);
  const { createEmbeddedPdfDoc } = await import('./embeddedPdfEngine');
  const pageWidth = 960;
  const pageHeight = 540;
  const margin = 56;
  const engine = await createEmbeddedPdfDoc({
    widthPt: pageWidth,
    heightPt: pageHeight,
    fontMode: getPref('fontMode') || 'compatible',
  });
  for (let index = 0; index < slides.length; index++) {
    progress(index + 1, slides.length);
    if (index > 0) engine.addPage(pageWidth, pageHeight);
    engine.drawRect({ x: 0, y: 0, width: pageWidth, height: pageHeight, fill: [24, 26, 32] });
    await engine.drawText(`Slide ${index + 1} / ${slides.length}`, {
      x: margin,
      y: 44,
      size: 13,
      fontFamily: 'Liberation Sans',
      bold: true,
      color: [180, 190, 205],
    });
    const text = String(slides[index] || '');
    const maxW = pageWidth - margin * 2;
    let size = 24;
    let lines = [];
    while (size >= 11) {
      lines = [];
      for (const para of text.split(/\r?\n/)) {
        let cur = '';
        for (const word of para.split(/\s+/)) {
          const next = cur ? `${cur} ${word}` : word;
          if (cur && (await engine.measureMixed(next, 'Liberation Sans', false, false, size)) > maxW) {
            lines.push(cur);
            cur = word;
          } else {
            cur = next;
          }
        }
        if (cur) lines.push(cur);
      }
      if (lines.length * size * 1.35 <= pageHeight - 140) break;
      size -= 1;
    }
    const lineHeight = size * 1.35;
    const maxLines = Math.max(1, Math.floor((pageHeight - 130) / lineHeight));
    let y = 96;
    for (const line of lines.slice(0, maxLines)) {
      await engine.drawText(line, { x: margin, y, size, fontFamily: 'Liberation Sans', color: [245, 245, 248] });
      y += lineHeight;
    }
  }
  const saved = await engine.save();
  saved.blob.__fontReport = saved.fontReport;
  return saved.blob;
}

// Top edges of flowing blocks (paragraphs, top-level tables and their rows)
// used as safe page-break positions for rendered legacy .doc documents.
function flowBlockTops(paper) {
  const base = paper.getBoundingClientRect().top;
  const root = paper.querySelector('.msdoc-root') || paper;
  const tops = [];
  const add = (el) => {
    const rect = el.getBoundingClientRect();
    if (!rect.width && !rect.height) return;
    tops.push(rect.top - base);
  };
  for (const el of root.querySelectorAll('table, .msdoc-paragraph, .msdoc-page-break, .msdoc-attachments')) {
    if (el.localName === 'table') {
      if (el.parentElement?.closest('table')) continue;
    } else if (el.closest('table')) continue;
    // Blank spacer paragraphs are common in legacy Word files; breaking at one
    // would start pages with empty space instead of at the top of real content.
    if (el.classList.contains('msdoc-paragraph') && !el.textContent.trim() && !el.querySelector('img, svg, table')) continue;
    add(el);
  }
  for (const row of root.querySelectorAll('tr')) {
    const table = row.closest('table');
    if (!table || table.parentElement?.closest('table')) continue;
    add(row);
  }
  return tops;
}

async function captureFlowingPages(html2canvas, out, paper, width, pageHeight, height, progress) {
  const inset = 40;
  const pages = planDocPages({ height, pageHeight, blockTops: flowBlockTops(paper), inset });
  for (let i = 0; i < pages.length; i++) {
    progress(i + 1, pages.length);
    const { start, end, top } = pages[i];
    const captureHeight = Math.max(1, Math.min(end - start, pageHeight - top));
    const scale = Math.min(2.5, 2400 / Math.max(width, 1), Math.sqrt(10000000 / Math.max(width * captureHeight, 1)));
    const capture = await html2canvas(paper, {
      backgroundColor: '#ffffff',
      scale,
      logging: false,
      useCORS: false,
      allowTaint: false,
      width,
      height: captureHeight,
      y: start,
      x: 0,
      windowWidth: Math.max(1200, Math.ceil(width)),
      windowHeight: Math.max(1600, Math.ceil(height)),
      scrollX: 0,
      scrollY: 0,
    });
    const image = await out.embedPng(await canvasPngBytes(capture));
    const page = out.addPage([width * 0.75, pageHeight * 0.75]);
    page.drawImage(image, {
      x: 0,
      y: (pageHeight - top - captureHeight) * 0.75,
      width: width * 0.75,
      height: captureHeight * 0.75,
    });
    capture.width = capture.height = 0;
  }
}

async function renderedLegacyDocToPdf(rendered, progress) {
  const [{ default: html2canvas }, { mountLegacyDoc }] = await Promise.all([import('html2canvas'), import('./msdoc')]);
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;left:-20000px;top:0;width:1400px;height:1600px;border:0;pointer-events:none';
  frame.setAttribute('aria-hidden', 'true');
  document.body.append(frame);
  const out = await PDFDocument.create();
  try {
    const layoutPage = rendered.layoutPages?.[0];
    const width = Math.max(240, Math.round(layoutPage?.width || 794));
    const naturalHeight = Math.max(240, Math.round(layoutPage?.height || 1123));
    const target = frame.contentDocument;
    target.open();
    target.write(`<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:#fff}.msdoc-root{width:100%!important;max-width:100%!important;min-height:${layoutPage ? 0 : naturalHeight}px!important;padding:${layoutPage ? 0 : '56px 48px 64px'}!important;background:#fff!important;color:#111!important;box-shadow:none!important;border-radius:0!important;overflow:visible!important;overflow-wrap:break-word!important}.msdoc-table-scroll{overflow:visible!important;max-width:100%!important}.msdoc-page-break{display:block!important;height:0!important;border:0!important;margin:0!important;padding:0!important}.msdoc-image{max-width:100%!important}</style></head><body></body></html>`);
    target.close();
    const paper = target.createElement('div');
    paper.style.cssText = `width:${width}px;margin:0;padding:0;background:#fff;color:#111;`;
    target.body.append(paper);
    mountLegacyDoc(paper, rendered);
    await target.fonts.ready;
    await waitForImages(paper);
    await nextFrame(target.defaultView);
    await nextFrame(target.defaultView);
    const height = Math.max(Math.ceil(paper.scrollHeight), Math.ceil(paper.offsetHeight), naturalHeight);
    if (layoutPage) {
      progress(1, Math.max(1, Math.ceil(height / naturalHeight)));
      await capturePage(html2canvas, out, paper, target, width, naturalHeight, height);
    } else {
      await captureFlowingPages(html2canvas, out, paper, width, naturalHeight, height, progress);
    }
  } finally {
    frame.remove();
  }
  return pdfBlob(await out.save());
}

async function legacyDocToPdf(file, progress) {
  let rendered = null;
  try {
    const { renderLegacyDocHtml } = await import('./msdoc');
    rendered = await renderLegacyDocHtml(file);
  } catch {
    rendered = null;
  }
  if (rendered) {
    try {
      return await renderedLegacyDocToPdf(rendered, progress);
    } catch {
      /* Fall back to extracted text when the rich render cannot be captured. */
    }
  }
  const { extractLegacyDoc } = await import('./legacyOffice');
  const body = await extractLegacyDoc(file);
  progress(1, 1);
  const { textToPdf } = await import('./pdfTools');
  return textToPdf({ title: file.name.replace(/\.[^.]+$/, ''), body });
}

export async function officeToPdf(file, progress = () => {}, options = {}) {
  if (/\.doc$/i.test(file.name)) return legacyDocToPdf(file, progress);
  if (/\.ppt$/i.test(file.name)) return legacyPptToPdf(file, progress);
  const rawData = await file.arrayBuffer();
  const isPptx = /\.pptx$/i.test(file.name);
  validateMagicBytes(new Uint8Array(rawData), isPptx ? 'pptx' : 'docx');

  // Parse the OOXML archive ONCE and reuse it across sanitization, font analysis,
  // vector conversion, and fallback rendering (eliminating 3 redundant ZIP parses).
  const sharedZip = await JSZip.loadAsync(rawData).catch(() => null);
  let data = rawData;
  if (sharedZip) {
    const { dirty } = await sanitizeZipInPlace(sharedZip).catch(() => ({ dirty: false }));
    if (dirty) {
      data = await sharedZip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' }).catch(() => rawData);
    }
  }

  const fontMode = options.fontMode || getPref('fontMode') || 'compatible';
  const fontLoader = options.fontLoader || null;

  // Enforce Exact Font Mode at the conversion engine level (protects Batch Convert too).
  const preFontReport = sharedZip ? await analyzeOfficeFonts(file, sharedZip).catch(() => null) : null;
  if (fontMode === 'exact' && preFontReport?.missing?.length > 0) {
    const details = (preFontReport.substitutions || []).map((s) => `${s.from} → ${s.to}`).join(', ');
    const err = new Error(`Exact Font Mode paused: missing font(s) (${details || preFontReport.missing.join(', ')}). Import missing fonts or switch to Compatible Font Mode.`);
    err.code = 'MISSING_FONTS';
    err.fontReport = preFontReport;
    throw err;
  }

  // Primary engine: native vector PDF with REAL embedded /FontFile2 TTF binaries,
  // searchable/selectable text, exact page dimensions, alignments, colors, tables,
  // Tamil/currency vector runs, and individual images.
  try {
    const vectorResult = isPptx
      ? await convertPptxToVectorPdf(data, progress, { fontMode, fontLoader, preloadedZip: sharedZip })
      : await convertDocxToVectorPdf(data, progress, { fontMode, fontLoader, preloadedZip: sharedZip });
    if (vectorResult?.blob && vectorResult.stats?.textCount > 0) {
      vectorResult.blob.__fontReport = vectorResult.fontReport;
      return vectorResult.blob;
    }
  } catch (err) {
    // NEVER swallow Exact Font Mode or restricted embedding errors into a DOM fallback!
    if (err?.code === 'MISSING_FONTS' || err?.code === 'RESTRICTED_FONT') {
      throw err;
    }
    if (err?.code !== 'NON_WINANSI_SCRIPT') {
      console.error('[officeToPdf] Vector conversion failed, falling back to DOM renderer:', err);
    }
  }

  const { default: html2canvas } = await import('html2canvas');
  const zip = await JSZip.loadAsync(data);
  const fontReport = await analyzeOfficeFonts(file, zip).catch(() => null);
  const fallbackStack = formatFontStack('', fontReport?.scripts || []);
  // A separate document prevents app themes/styles from changing document appearance.
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;left:-20000px;top:0;width:1400px;height:1600px;border:0;pointer-events:none';
  frame.setAttribute('aria-hidden', 'true'); document.body.append(frame);
  const target = frame.contentDocument;
  target.open();
  target.write(`<!doctype html><html><head><meta charset="utf-8"><style>
    :root { color-scheme: light; }
    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      background: #ffffff !important;
      color: #000000 !important;
      font-family: ${fallbackStack.replace(/"/g, "'")};
      -webkit-font-smoothing: antialiased;
      text-rendering: geometricPrecision;
    }
    section.office-page {
      margin: 0 !important;
      box-shadow: none !important;
      border: 0 !important;
      background: #ffffff !important;
      overflow: hidden !important;
      position: relative;
    }
    section.office-page table {
      border-collapse: collapse;
      max-width: 100%;
    }
    section.office-page img {
      max-width: 100%;
    }
    section.office-page p {
      overflow-wrap: break-word;
    }
  </style></head><body></body></html>`);
  target.close();
  const container = target.createElement('div'); target.body.append(container);
  const out = await PDFDocument.create();
  let preview;
  try {
    if (/\.pptx$/i.test(file.name)) {
      const xml = await zip.file('ppt/presentation.xml')?.async('string');
      const parsed = safeParseXml(xml || '');
      const size = parsed.getElementsByTagNameNS('*', 'sldSz')[0];
      const width = Number(size?.getAttribute('cx') || 9144000) / 12700;
      const height = Number(size?.getAttribute('cy') || 5143500) / 12700;
      frame.style.width = `${Math.max(1400, Math.ceil(width) + 40)}px`;
      frame.style.height = `${Math.max(1600, Math.ceil(height) + 40)}px`;
      const { init } = await import('pptx-preview');
      preview = init(container, { width, height, mode: 'slide' });
      const pptx = await preview.load(data);
      const total = pptx?.slides?.length || 0;
      if (!total) throw new Error('No PowerPoint slides could be rendered.');
      await target.fonts.ready;
      for (let i = 0; i < total; i++) {
        progress(i + 1, total);
        preview.renderSingleSlide(i);
        await waitForImages(container);
        await nextFrame(target.defaultView);
        const slide = container.querySelector(`.pptx-preview-slide-wrapper-${i}`) || container.querySelector('[class*="pptx-preview-slide-wrapper-"]');
        if (!slide) throw new Error('PowerPoint slide could not be rendered.');
        const sw = slide.offsetWidth || width;
        const sh = slide.offsetHeight || height;
        const scale = Math.min(2.5, 2400 / Math.max(sw, 1), Math.sqrt(10000000 / Math.max(sw * sh, 1)));
        const capture = await html2canvas(slide, {
          backgroundColor: '#ffffff',
          scale,
          logging: false,
          useCORS: false,
          allowTaint: false,
          width: sw,
          height: sh,
          x: 0,
          y: 0,
          windowWidth: Math.ceil(sw),
          windowHeight: Math.ceil(sh),
          scrollX: 0,
          scrollY: 0,
        });
        const pngBytes = await canvasPngBytes(capture);
        const image = await out.embedPng(pngBytes);
        out.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
        capture.width = capture.height = 0;
      }
      return pdfBlob(await out.save());
    }

    const { renderAsync } = await import('docx-preview');
    await renderAsync(data, container, container, {
      className: 'office-page',
      inWrapper: false,
      breakPages: true,
      ignoreWidth: false,
      ignoreHeight: false,
      ignoreFonts: false,
      ignoreLastRenderedPageBreak: false,
      renderHeaders: true,
      renderFooters: true,
      renderFootnotes: true,
      renderEndnotes: true,
      renderComments: false,
      useBase64URL: true,
      renderAltChunks: false,
      trimXmlDeclaration: true,
    });
    await target.fonts.ready;
    await waitForImages(container);
    await applyWordLayout(container, data, zip);
    // Enforce exact Word section page dimensions from word/document.xml when available.
    const docXml = await zip.file('word/document.xml')?.async('string');
    const pageSpecs = extractDocxPageSpecs(docXml || '');
    const initialPages = [...container.querySelectorAll('section.office-page')];
    if (pageSpecs.length === 1 && initialPages.length >= 1) {
      const spec = pageSpecs[0];
      for (const sec of initialPages) {
        sec.style.width = `${spec.widthPx}px`;
        sec.style.minHeight = `${spec.heightPx}px`;
      }
    }
    await target.fonts.ready;
    await nextFrame(target.defaultView);
    await nextFrame(target.defaultView);
    // Read the pages after layout: section breaks can split one rendered
    // section into several page elements.
    const pages = [...container.querySelectorAll('section.office-page')];
    if (!pages.length) throw new Error('No Word pages could be rendered.');
    for (let i = 0; i < pages.length; i++) {
      progress(i + 1, pages.length);
      await new Promise((r) => setTimeout(r, 0));
      const page = pages[i];
      const spec = pageSpecs[Math.min(i, Math.max(0, pageSpecs.length - 1))];
      const width = page.getBoundingClientRect().width || spec?.widthPx || 793.7;
      const naturalHeight = parseFloat(target.defaultView.getComputedStyle(page).minHeight) || spec?.heightPx || page.getBoundingClientRect().height;
      const height = Math.max(page.scrollHeight, page.getBoundingClientRect().height);
      if (!width || !height) throw new Error('The document page has invalid dimensions.');
      const artwork = page.querySelector(':scope > img[data-page-artwork]');
      if (artwork?.src.startsWith('data:image/png;base64,') && !page.textContent.trim() &&
          !page.querySelector('header,footer,svg,table,canvas')) {
        const image = await out.embedPng(artwork.src);
        const size = [width * 0.75, naturalHeight * 0.75];
        out.addPage(size).drawImage(image, { x: 0, y: 0, width: size[0], height: size[1] });
        continue;
      }
      await capturePage(html2canvas, out, page, target, width, naturalHeight, height);
    }
    return pdfBlob(await out.save());
  } finally { preview?.destroy(); frame.remove(); }
}
