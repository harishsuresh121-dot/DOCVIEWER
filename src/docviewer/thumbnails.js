const cache = new Map();
const queue = [];
let active = 0;
const MAX_ACTIVE = 2;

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
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', 0.78);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function pdfThumb(blob) {
  const [pdfjsLib, workerModule] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;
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
  try {
    doc = await task.promise;
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 260 / Math.max(base.width, 1) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    return canvas.toDataURL('image/jpeg', 0.74);
  } finally {
    try {
      await (doc ? doc.destroy() : task.destroy());
    } catch {
      /* ignore cleanup */
    }
  }
}

/** Returns a small data URL preview for PDFs and images, cached in memory. */
export function getThumbnail(file) {
  if (!file?.blob || (file.type !== 'pdf' && file.type !== 'image')) return Promise.resolve('');
  if (cache.has(file.id)) return cache.get(file.id);
  const promise = schedule(() => (file.type === 'pdf' ? pdfThumb(file.blob) : imageThumb(file.blob))).catch(() => '');
  cache.set(file.id, promise);
  return promise;
}

export function dropThumbnail(id) {
  cache.delete(id);
}

export function clearThumbnailCache() {
  cache.clear();
}
