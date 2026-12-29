import { PDFDocument, degrees } from 'pdf-lib';

const pageImageErrorMsg = () => 'Could not read that image. Please choose a valid PNG, JPEG or WebP image.';

async function decodeImage(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file);
    } catch {
      /* Fall back to an image element below. */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(pageImageErrorMsg()));
      image.src = url;
    });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

async function embedImage(doc, file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    if (bytes[0] === 137 && bytes[1] === 80) return await doc.embedPng(bytes);
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return await doc.embedJpg(bytes);
  } catch {
    /* Re-encode through a canvas below. */
  }
  const bitmap = await decodeImage(file);
  const canvas = document.createElement('canvas');
  const ratio = Math.min(1, 4096 / Math.max(bitmap.width || bitmap.naturalWidth || 1, bitmap.height || bitmap.naturalHeight || 1));
  canvas.width = Math.max(1, Math.round((bitmap.width || bitmap.naturalWidth || 1) * ratio));
  canvas.height = Math.max(1, Math.round((bitmap.height || bitmap.naturalHeight || 1) * ratio));
  const context = canvas.getContext('2d');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  try {
    const jpeg = await new Promise((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error(pageImageErrorMsg()))), 'image/jpeg', 0.92);
    });
    return await doc.embedJpg(await jpeg.arrayBuffer());
  } finally {
    canvas.width = canvas.height = 0;
  }
}

export const pdfBlob = bytes => new Blob([bytes], { type: 'application/pdf' });
export const baseName = name => (name || 'Document').replace(/\.[^.]+$/, '');
export function safeOutputName(name, suffix = '', ext = 'pdf') {
  const cleaned = String(name || 'Document')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.[^.]+$/, '')
    .slice(0, 160) || 'Document';
  return `${cleaned}${suffix}.${ext.replace(/^\./, '')}`;
}
export function validateMagicBytes(bytes, expectedType) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  if (!arr.length) throw new Error('The selected file is empty (0 bytes).');
  if (expectedType === 'pdf') {
    const head = new TextDecoder('ascii').decode(arr.subarray(0, Math.min(1024, arr.length)));
    if (!head.includes('%PDF-')) throw new Error('This file is not a valid PDF document.');
  } else if (expectedType === 'zip' || expectedType === 'docx' || expectedType === 'pptx' || expectedType === 'xlsx') {
    if (arr.length < 4 || arr[0] !== 0x50 || arr[1] !== 0x4b) throw new Error('This file is not a valid Office Open XML document.');
  } else if (expectedType === 'doc' || expectedType === 'ppt' || expectedType === 'xls') {
    const isOle = arr.length >= 8 && arr[0] === 0xd0 && arr[1] === 0xcf && arr[2] === 0x11 && arr[3] === 0xe0;
    const isZip = arr.length >= 4 && arr[0] === 0x50 && arr[1] === 0x4b;
    if (!isOle && !isZip) throw new Error('This file is not a valid legacy Office document.');
  }
  return true;
}
export function parseRanges(value, count) {
  if (!Number.isInteger(count) || count < 1) throw new Error('No PDF pages found.');
  if (!String(value).trim()) throw new Error('Enter page numbers or ranges, for example 1-3, 5.');
  return String(value).split(',').map(part => {
    const match = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!match) throw new Error('Use page numbers or ranges, for example 1-3, 5.');
    const start = Number(match[1]), end = Number(match[2] || start);
    if (start < 1 || end < start || end > count) throw new Error(`Pages must be between 1 and ${count}, with each range in ascending order.`);
    return Array.from({ length: end - start + 1 }, (_, i) => start - 1 + i);
  });
}
export async function splitPdf(file, { ranges, mode = 'ranges', every = 1, combine = false }) {
  const source = await PDFDocument.load(await file.arrayBuffer());
  const count = source.getPageCount();
  let groups;
  if (mode === 'each' || mode === 'fixed') {
    const step = mode === 'each' ? 1 : Number(every);
    if (!Number.isInteger(step) || step < 1 || step > count) throw new Error('Invalid number of pages per file.');
    groups = [];
    for (let i = 0; i < count; i += step) groups.push(Array.from({ length: Math.min(step, count - i) }, (_, j) => i + j));
  } else if (mode === 'odd') {
    const oddPages = Array.from({ length: count }, (_, i) => i).filter((i) => i % 2 === 0);
    if (!oddPages.length) throw new Error('No odd pages found.');
    groups = [oddPages];
  } else if (mode === 'even') {
    const evenPages = Array.from({ length: count }, (_, i) => i).filter((i) => i % 2 === 1);
    if (!evenPages.length) throw new Error('This document has no even pages to extract.');
    groups = [evenPages];
  } else groups = parseRanges(ranges, count);
  if (combine) groups = [groups.flat()];
  const output = [];
  for (let i = 0; i < groups.length; i++) {
    const doc = await PDFDocument.create();
    for (const page of await doc.copyPages(source, groups[i])) doc.addPage(page);
    output.push({ name: `${baseName(file.name)}-${i + 1}.pdf`, blob: pdfBlob(await doc.save()) });
  }
  return output;
}
export async function managePdf(file, pages) {
  if (!pages.length) throw new Error('Keep at least one page.');
  const source = await PDFDocument.load(await file.arrayBuffer());
  const firstSize = source.getPageCount() ? source.getPage(0).getSize() : null;
  const defaultWidth = firstSize?.width || 595.28;
  const defaultHeight = firstSize?.height || 841.89;
  const doc = await PDFDocument.create();
  for (const entry of pages) {
    if (entry.insert === 'blank') {
      doc.addPage([defaultWidth, defaultHeight]);
      continue;
    }
    if (entry.insert === 'image') {
      const image = await embedImage(doc, entry.file);
      const landscape = image.width >= image.height;
      const pageWidth = landscape ? 841.89 : 595.28;
      const pageHeight = landscape ? 595.28 : 841.89;
      const margin = 24;
      const scale = Math.min((pageWidth - margin * 2) / image.width, (pageHeight - margin * 2) / image.height);
      const width = image.width * scale;
      const height = image.height * scale;
      const page = doc.addPage([pageWidth, pageHeight]);
      page.drawImage(image, { x: (pageWidth - width) / 2, y: (pageHeight - height) / 2, width, height });
      continue;
    }
    const [page] = await doc.copyPages(source, [entry.index]);
    page.setRotation(degrees((page.getRotation().angle + (entry.rotation || 0) + 360) % 360));
    doc.addPage(page);
  }
  return pdfBlob(await doc.save());
}
export function validRename(name, original) {
  const ext = original.match(/\.[^.]+$/)?.[0] || '';
  let value = name.trim();
  if (ext && value.toLowerCase().endsWith(ext.toLowerCase())) value = value.slice(0, -ext.length).trim();
  if (!value || /[<>:"/\\|?*\u0000-\u001f]/.test(value) || /^\.+$/.test(value)) throw new Error('Enter a valid file name.');
  if (value.length > 180) throw new Error('File name is too long.');
  return value + ext;
}
