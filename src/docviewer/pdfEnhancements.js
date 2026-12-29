// Pure-JS lossless PDF enhancement utilities using pdf-lib (100% offline).
// Preserves original fonts, vectors, selectable text, images, and annotations.

import { PDFDocument, StandardFonts, rgb, degrees } from 'pdf-lib';

function hexToRgb(hex = '#666666') {
  const clean = String(hex).replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  return rgb(
    Number.isFinite(r) ? r : 0.4,
    Number.isFinite(g) ? g : 0.4,
    Number.isFinite(b) ? b : 0.4,
  );
}

/** Add a vector text watermark to every page of a PDF (preserves original content losslessly). */
export async function addWatermarkToPdf(fileOrBytes, options = {}) {
  const {
    text = 'CONFIDENTIAL',
    fontSize = 48,
    opacity = 0.22,
    rotation = 45,
    color = '#888888',
  } = options;
  if (!String(text).trim()) throw new Error('Enter watermark text.');
  const bytes = fileOrBytes instanceof Uint8Array
    ? fileOrBytes
    : new Uint8Array(await fileOrBytes.arrayBuffer());
  const doc = await PDFDocument.load(bytes);
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const safeSize = Math.max(10, Math.min(160, Number(fontSize) || 48));
  const safeOpacity = Math.max(0.05, Math.min(1, Number(opacity) || 0.22));
  const col = hexToRgb(color);

  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
    const tw = font.widthOfTextAtSize(text, safeSize);
    const th = font.heightAtSize(safeSize);
    page.drawText(text, {
      x: (width - tw) / 2,
      y: (height - th) / 2,
      size: safeSize,
      font,
      color: col,
      opacity: safeOpacity,
      rotate: degrees(Number(rotation) || 0),
    });
  }
  return new Blob([await doc.save()], { type: 'application/pdf' });
}

/** Add vector page numbers to every page of a PDF (preserves original content losslessly). */
export async function addPageNumbersToPdf(fileOrBytes, options = {}) {
  const {
    position = 'bottom-center', // 'bottom-left' | 'bottom-center' | 'bottom-right' | 'top-center'
    format = 'n-of-total', // 'n' | 'n-slash' | 'n-of-total'
    fontSize = 10,
    margin = 28,
    color = '#4B5563',
    startAt = 1,
  } = options;
  const bytes = fileOrBytes instanceof Uint8Array
    ? fileOrBytes
    : new Uint8Array(await fileOrBytes.arrayBuffer());
  const doc = await PDFDocument.load(bytes);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  const total = pages.length;
  const safeSize = Math.max(6, Math.min(36, Number(fontSize) || 10));
  const col = hexToRgb(color);

  for (let i = 0; i < total; i++) {
    const page = pages[i];
    const { width, height } = page.getSize();
    const num = (Number(startAt) || 1) + i;
    const label = format === 'n'
      ? `${num}`
      : format === 'n-slash'
        ? `${num} / ${total}`
        : `Page ${num} of ${total}`;
    const tw = font.widthOfTextAtSize(label, safeSize);
    const x = position.endsWith('left')
      ? margin
      : position.endsWith('right')
        ? width - tw - margin
        : (width - tw) / 2;
    const y = position.startsWith('top') ? height - margin : margin;
    page.drawText(label, { x, y, size: safeSize, font, color: col });
  }
  return new Blob([await doc.save()], { type: 'application/pdf' });
}

/** Losslessly crop margins on every PDF page using PDF CropBox (preserves all content). */
export async function cropPdf(fileOrBytes, margins = {}) {
  const top = Math.max(0, Number(margins.top) || 0);
  const right = Math.max(0, Number(margins.right) || 0);
  const bottom = Math.max(0, Number(margins.bottom) || 0);
  const left = Math.max(0, Number(margins.left) || 0);

  const bytes = fileOrBytes instanceof Uint8Array
    ? fileOrBytes
    : new Uint8Array(await fileOrBytes.arrayBuffer());
  const doc = await PDFDocument.load(bytes);

  for (const page of doc.getPages()) {
    const box = page.getCropBox();
    const newWidth = box.width - left - right;
    const newHeight = box.height - top - bottom;
    if (newWidth < 36 || newHeight < 36) {
      throw new Error('Crop margins are too large for this page size.');
    }
    page.setCropBox(box.x + left, box.y + bottom, newWidth, newHeight);
  }
  return new Blob([await doc.save()], { type: 'application/pdf' });
}
