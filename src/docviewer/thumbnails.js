const MAX_CACHE = 80;
const cache = new Map();
const queue = [];
let active = 0;
const MAX_ACTIVE = 2;
let pdfjsPromise = null;

function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]).then(([pdfjsLib, workerModule]) => {
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;
      return pdfjsLib;
    }).catch((error) => {
      pdfjsPromise = null;
      throw error;
    });
  }
  return pdfjsPromise;
}

function lruSet(key, value) {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, value);
  while (cache.size > MAX_CACHE) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
}

function pump() {
  while (active < MAX_ACTIVE && queue.length) {
    const job = queue.shift();
    active += 1;
    Promise.resolve()
      .then(job.task)
      .then(job.resolve, job.reject)
      .finally(() => {
        active -= 1;
        pump();
      });
  }
}

function schedule(task) {
  return new Promise((resolve, reject) => {
    queue.push({ task, resolve, reject });
    pump();
  });
}

async function imageThumb(blob) {
  const url = URL.createObjectURL(blob);
  const canvas = document.createElement('canvas');
  try {
    const image = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Image thumbnail failed'));
      img.src = url;
    });
    const maxW = 260;
    const maxH = 320;
    const ratio = Math.min(maxW / Math.max(image.naturalWidth || 1, 1), maxH / Math.max(image.naturalHeight || 1, 1), 1);
    const width = Math.max(1, Math.round((image.naturalWidth || 1) * ratio));
    const height = Math.max(1, Math.round((image.naturalHeight || 1) * ratio));
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', 0.78);
  } finally {
    canvas.width = canvas.height = 0;
    URL.revokeObjectURL(url);
  }
}

async function pdfThumb(blob) {
  const pdfjsLib = await loadPdfjs();
  const data = await blob.arrayBuffer();
  const task = pdfjsLib.getDocument({
    data,
    isEvalSupported: false,
    cMapUrl: '/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
    wasmUrl: '/pdfjs/wasm/',
  });
  let doc;
  let page;
  const canvas = document.createElement('canvas');
  try {
    doc = await task.promise;
    page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 260 / Math.max(base.width, 1) });
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    return canvas.toDataURL('image/jpeg', 0.74);
  } finally {
    canvas.width = canvas.height = 0;
    try { page?.cleanup(); } catch { /* ignore cleanup */ }
    try {
      await (doc ? doc.destroy() : task.destroy());
    } catch {
      /* ignore cleanup */
    }
  }
}

/** Returns a small data URL preview for PDFs and images, bounded LRU-cached in memory. */
export function getThumbnail(file) {
  if (!file?.blob || (file.type !== 'pdf' && file.type !== 'image')) return Promise.resolve('');
  if (cache.has(file.id)) {
    const hit = cache.get(file.id);
    lruSet(file.id, hit);
    return hit;
  }
  const promise = schedule(() => (file.type === 'pdf' ? pdfThumb(file.blob) : imageThumb(file.blob))).catch(() => {
    cache.delete(file.id);
    return '';
  });
  lruSet(file.id, promise);
  return promise;
}

export function getThumbnailCacheSize() {
  return cache.size;
}

export function dropThumbnail(id) {
  cache.delete(id);
}

export function clearThumbnailCache() {
  cache.clear();
}
