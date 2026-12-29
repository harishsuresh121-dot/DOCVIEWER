import { translate } from './i18n';
import { hasNonLatin1 } from './fontEngine';
import { vectorUnicodeTextToPdf } from './vectorUnicodePdf';

export { vectorUnicodeTextToPdf };

const PAGE_PRESETS = {
  a4: [595.28, 841.89],
  a3: [841.89, 1190.55],
  letter: [612, 792],
  legal: [612, 1008],
};

const QUALITY_PROFILES = {
  original: { maxDim: 8192, jpegQuality: 0.98, recompressPng: false },
  high: { maxDim: 4096, jpegQuality: 0.92, recompressPng: false },
  balanced: { maxDim: 2400, jpegQuality: 0.8, recompressPng: true },
  small: { maxDim: 1600, jpegQuality: 0.62, recompressPng: true },
};

async function decodeOrientedImage(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      try {
        return await createImageBitmap(file);
      } catch {
        /* Fall back to HTMLImageElement below. */
      }
    }
  }
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(translate('err.imageRead')));
      img.src = url;
    });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function imageHasAlpha(ctx, width, height) {
  try {
    const sampleW = Math.min(width, 64);
    const sampleH = Math.min(height, 64);
    const data = ctx.getImageData(0, 0, sampleW, sampleH).data;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 250) return true;
    }
  } catch {
    return false;
  }
  return false;
}

export async function imagesToPdf(files, title = translate('filename.scannedDocument'), options = {}) {
  if (!files.length) throw new Error(translate('err.noImages'));
  const { PDFDocument, degrees } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const profile = QUALITY_PROFILES[options.quality] || QUALITY_PROFILES.original;
  const layout = options.layout || 'fit'; // 'fit' | 'fill' | 'original'
  const orientation = options.orientation || 'auto'; // 'auto' | 'portrait' | 'landscape'
  const useDirect = options.quality === 'original' || options.quality === 'high' || !options.quality;

  for (const entry of files) {
    const file = entry.file || entry;
    if (!file || file.size === 0) throw new Error(`${file?.name || 'Image'}: ${translate('err.imageRead')} (empty file)`);
    let image;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const isPng = bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71;
    const isJpg = bytes[0] === 0xff && bytes[1] === 0xd8;

    // Direct PNG/JPEG embedding preserves exact original bytes, metadata and transparency.
    try {
      if (useDirect && isPng) image = await doc.embedPng(bytes);
      else if (useDirect && isJpg && !profile.recompressPng) image = await doc.embedJpg(bytes);
    } catch {
      image = null;
    }

    if (!image) {
      try {
        const bitmap = await decodeOrientedImage(file);
        const bw = bitmap.width || bitmap.naturalWidth || 1;
        const bh = bitmap.height || bitmap.naturalHeight || 1;
        const ratio = Math.min(1, profile.maxDim / Math.max(bw, bh));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bw * ratio));
        canvas.height = Math.max(1, Math.round(bh * ratio));
        const ctx = canvas.getContext('2d');
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close?.();

        const keepPng = (isPng || /\.webp$/i.test(file.name) || /^image\/(png|webp)$/.test(file.type)) &&
          (!profile.recompressPng || imageHasAlpha(ctx, canvas.width, canvas.height));

        if (keepPng) {
          const pngBytes = await new Promise((resolve, reject) =>
            canvas.toBlob((b) => (b ? b.arrayBuffer().then(resolve, reject) : reject(new Error(translate('err.imageRead')))), 'image/png'),
          );
          image = await doc.embedPng(pngBytes);
        } else {
          const bgCanvas = document.createElement('canvas');
          bgCanvas.width = canvas.width;
          bgCanvas.height = canvas.height;
          const bctx = bgCanvas.getContext('2d');
          bctx.fillStyle = '#ffffff';
          bctx.fillRect(0, 0, bgCanvas.width, bgCanvas.height);
          bctx.drawImage(canvas, 0, 0);
          const jpgBytes = await new Promise((resolve, reject) =>
            bgCanvas.toBlob((b) => (b ? b.arrayBuffer().then(resolve, reject) : reject(new Error(translate('err.imageRead')))), 'image/jpeg', profile.jpegQuality),
          );
          image = await doc.embedJpg(jpgBytes);
          bgCanvas.width = bgCanvas.height = 0;
        }
        canvas.width = canvas.height = 0;
      } catch {
        throw new Error(`${file.name}: ${translate('err.imageRead')} (PNG, JPEG or WebP)`);
      }
    }

    const rotation = (((entry.rotation || 0) % 360) + 360) % 360;
    const rotated = rotation === 90 || rotation === 270;
    const iw = rotated ? image.height : image.width;
    const ih = rotated ? image.width : image.height;
    let width;
    let height;
    const preset = PAGE_PRESETS[options.pageSize];
    if (preset) {
      const [pw, ph] = preset;
      const isLandscape = orientation === 'landscape' ? true : orientation === 'portrait' ? false : iw > ih;
      width = isLandscape ? Math.max(pw, ph) : Math.min(pw, ph);
      height = isLandscape ? Math.min(pw, ph) : Math.max(pw, ph);
    } else {
      const scale = Math.min(0.75, 14400 / Math.max(iw, ih));
      width = iw * scale;
      height = ih * scale;
    }

    const marginValue = options.margin === 'none'
      ? 0
      : typeof options.margin === 'number'
        ? Math.max(0, options.margin)
        : Math.min(20, Math.min(width, height) / 10);

    const availW = Math.max(1, width - 2 * marginValue);
    const availH = Math.max(1, height - 2 * marginValue);
    const scale = layout === 'fill'
      ? Math.max(availW / iw, availH / ih)
      : layout === 'original'
        ? Math.min(1, availW / iw, availH / ih)
        : Math.min(availW / iw, availH / ih);

    const w = image.width * scale;
    const h = image.height * scale;
    const x = (width - iw * scale) / 2;
    const y = (height - ih * scale) / 2;
    const offsets = { 0: [x, y], 90: [x + h, y], 180: [x + w, y + h], 270: [x, y + w] };
    const [dx, dy] = offsets[rotation] || offsets[0];
    doc.addPage([width, height]).drawImage(image, { x: dx, y: dy, width: w, height: h, rotate: degrees(rotation) });
    options.progress?.(doc.getPageCount(), files.length);
  }
  doc.setTitle(title);
  doc.setCreator('DOCVIEWER');
  return new Blob([await doc.save()], { type: 'application/pdf' });
}

export async function textToPdf(options = {}) {
  const {
    title = translate('create.untitled'),
    body = '',
    fontFamily = '',
    fontSize = 12,
    textColor = '#303034',
    backgroundColor = '#ffffff',
    pageSize = 'a4',
    margin = 56,
    lineSpacing = 1.45,
    pageNumbers = false,
    align = 'left',
    fontMode = 'compatible',
    fontLoader = null,
  } = options;

  // Always generate genuine searchable, selectable vector PDF text using our
  // centralized embedded-font engine (/FontFile2 + /ToUnicode CMap) — NEVER
  // unembedded StandardFonts or full-page canvas screenshots.
  return vectorUnicodeTextToPdf({
    title,
    body,
    fontFamily: fontFamily || 'Liberation Sans',
    fontSize,
    textColor,
    backgroundColor,
    pageSize,
    margin,
    lineSpacing,
    pageNumbers,
    align,
    fontMode,
    fontLoader,
  });
}

export async function wordToPdf(file) {
  const { officeToPdf } = await import('./officeConvert');
  return officeToPdf(file);
}

export async function mergePdfs(files) {
  const { PDFDocument } = await import('pdf-lib');
  if (files.length < 2) throw new Error("Choose at least two PDFs to merge.");
  const merged = await PDFDocument.create();
  for (const file of files) {
    const source = await PDFDocument.load(await file.arrayBuffer());
    const pages = await merged.copyPages(source, source.getPageIndices());
    pages.forEach((page) => merged.addPage(page));
  }
  merged.setTitle(translate('filename.mergedDocument'));
  const bytes = await merged.save();
  return new Blob([bytes], { type: 'application/pdf' });
}
