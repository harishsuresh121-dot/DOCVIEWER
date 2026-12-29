/**
 * Document scanning helpers: grab a frame from the live camera, optionally trim the
 * surrounding table/background, and hand back a JPEG blob ready for PDF creation.
 * The edge detection is intentionally lightweight (runs offline in the WebView):
 * it estimates the background colour from the frame border and keeps the bounding
 * box of everything that differs from it.
 */

const MAX_WIDTH = 1600;

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

function canvasToBlob(canvas, type = 'image/jpeg', quality = 0.9) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('encode'))), type, quality);
  });
}

/** Estimate the background colour from the outer border pixels of the frame. */
function borderBackground(data, width, height) {
  const reds = [];
  const greens = [];
  const blues = [];
  const stepX = Math.max(1, Math.floor(width / 60));
  const stepY = Math.max(1, Math.floor(height / 60));
  const sample = (x, y) => {
    const index = (y * width + x) * 4;
    reds.push(data[index]);
    greens.push(data[index + 1]);
    blues.push(data[index + 2]);
  };
  for (let x = 0; x < width; x += stepX) {
    sample(x, 0);
    sample(x, Math.min(height - 1, 1));
    sample(x, height - 1);
    sample(x, Math.max(0, height - 2));
  }
  for (let y = 0; y < height; y += stepY) {
    sample(0, y);
    sample(1, y);
    sample(width - 1, y);
    sample(Math.max(0, width - 2), y);
  }
  return [median(reds), median(greens), median(blues)];
}

/**
 * Trim the background around the document. Returns a new canvas (or the original canvas
 * when nothing clearly stands out, e.g. the page already fills the frame).
 */
export function cropToDocument(canvas, { threshold = 36, minCoverage = 0.1 } = {}) {
  const width = canvas.width;
  const height = canvas.height;
  if (width < 60 || height < 60) return canvas;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let image;
  try {
    image = ctx.getImageData(0, 0, width, height);
  } catch {
    return canvas;
  }
  const { data } = image;
  const [bgR, bgG, bgB] = borderBackground(data, width, height);

  const rowCounts = new Uint32Array(height);
  const colCounts = new Uint32Array(width);
  const pixelStep = width * height > 2200000 ? 2 : 1;
  const isContent = (index) => {
    const r = data[index];
    const g = data[index + 1];
    const b = data[index + 2];
    return Math.max(Math.abs(r - bgR), Math.abs(g - bgG), Math.abs(b - bgB)) > threshold;
  };

  for (let y = 0; y < height; y += pixelStep) {
    let rowCount = 0;
    for (let x = 0; x < width; x += pixelStep) {
      if (isContent((y * width + x) * 4)) {
        rowCount += 1;
        colCounts[x] += 1;
      }
    }
    rowCounts[y] = rowCount;
  }

  const sampledWidth = Math.ceil(width / pixelStep);
  const sampledHeight = Math.ceil(height / pixelStep);
  let top = -1;
  let bottom = -1;
  let left = -1;
  let right = -1;

  for (let y = 0; y < height; y += pixelStep) {
    if (rowCounts[y] > sampledWidth * minCoverage) {
      if (top === -1) top = y;
      bottom = y;
    }
  }
  for (let x = 0; x < width; x += pixelStep) {
    if (colCounts[x] > sampledHeight * minCoverage) {
      if (left === -1) left = x;
      right = x;
    }
  }

  if (top < 0 || left < 0 || bottom <= top || right <= left) return canvas;

  const fullArea = width * height;
  const cropW = right - left + 1;
  const cropH = bottom - top + 1;
  const area = cropW * cropH;
  // Too small (noise/shadows) or basically the whole frame: keep the full image.
  if (area < fullArea * 0.16 || area > fullArea * 0.985) return canvas;
  // Reject slivers: a document page is at least a third of the frame in both directions.
  if (cropW < width * 0.32 || cropH < height * 0.32) return canvas;

  const margin = Math.round(Math.min(cropW, cropH) * 0.025);
  const sx = Math.max(0, left - margin);
  const sy = Math.max(0, top - margin);
  const sw = Math.min(width - sx, cropW + margin * 2);
  const sh = Math.min(height - sy, cropH + margin * 2);
  const out = makeCanvas(sw, sh);
  out.getContext('2d').drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
  return out;
}

/**
 * Estimate uneven lighting / shadows on a small grid and normalize pixel brightness
 * so shadowed white paper becomes flat, bright white while keeping ink & colors crisp.
 */
function buildShadowMap(data, width, height, gridSize = 24) {
  const gw = Math.max(4, Math.min(gridSize, width));
  const gh = Math.max(4, Math.min(gridSize, height));
  const cellW = width / gw;
  const cellH = height / gh;
  const map = new Float32Array(gw * gh);

  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const x0 = Math.floor(gx * cellW);
      const y0 = Math.floor(gy * cellH);
      const x1 = Math.min(width, Math.ceil((gx + 1) * cellW));
      const y1 = Math.min(height, Math.ceil((gy + 1) * cellH));
      const stepX = Math.max(1, Math.floor((x1 - x0) / 8));
      const stepY = Math.max(1, Math.floor((y1 - y0) / 8));
      let maxL = 120;
      const samples = [];
      for (let y = y0; y < y1; y += stepY) {
        for (let x = x0; x < x1; x += stepX) {
          const i = (y * width + x) * 4;
          const l = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          samples.push(l);
        }
      }
      if (samples.length) {
        samples.sort((a, b) => a - b);
        // 88th percentile approximates local paper brightness without being skewed by dark text.
        maxL = Math.max(85, samples[Math.floor(samples.length * 0.88)]);
      }
      map[gy * gw + gx] = maxL;
    }
  }
  return { map, gw, gh, cellW, cellH };
}

function sampleShadowMap(sm, x, y) {
  const fx = Math.max(0, Math.min(sm.gw - 1.001, x / sm.cellW - 0.5));
  const fy = Math.max(0, Math.min(sm.gh - 1.001, y / sm.cellH - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const dx = fx - x0;
  const dy = fy - y0;
  const i00 = sm.map[y0 * sm.gw + x0];
  const i10 = sm.map[y0 * sm.gw + x0 + 1];
  const i01 = sm.map[(y0 + 1) * sm.gw + x0];
  const i11 = sm.map[(y0 + 1) * sm.gw + x0 + 1];
  return (i00 * (1 - dx) + i10 * dx) * (1 - dy) + (i01 * (1 - dx) + i11 * dx) * dy;
}

/** Fast 3x3 unsharp-style sharpening pass for crisp printed & handwritten text. */
function sharpenCanvas(canvas, amount = 0.38) {
  const width = canvas.width;
  const height = canvas.height;
  if (width < 4 || height < 4) return;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const srcImg = ctx.getImageData(0, 0, width, height);
  const src = srcImg.data;
  const out = new Uint8ClampedArray(src);
  const row = width * 4;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * row + x * 4;
      for (let c = 0; c < 3; c++) {
        const center = src[i + c];
        const avg = (src[i - 4 + c] + src[i + 4 + c] + src[i - row + c] + src[i + row + c]) * 0.25;
        out[i + c] = Math.max(0, Math.min(255, Math.round(center + (center - avg) * amount)));
      }
    }
  }
  ctx.putImageData(new ImageData(out, width, height), 0, 0);
}

/**
 * Apply pro offline document scan filters with real shadow removal and text sharpening,
 * preserving signatures, stamps, and logos cleanly.
 * filter: 'original' | 'magic' | 'gray' | 'bw'
 */
export function enhanceDocumentCanvas(canvas, filter = 'original') {
  if (!filter || filter === 'original') return canvas;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return canvas;
  let img;
  try {
    img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  } catch {
    return canvas;
  }
  const d = img.data;
  const width = canvas.width;
  const height = canvas.height;
  const sm = buildShadowMap(d, width, height, 24);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const paperL = sampleShadowMap(sm, x, y);
      const gain = 248 / paperL;

      let r = d[i] * gain;
      let g = d[i + 1] * gain;
      let b = d[i + 2] * gain;

      if (filter === 'gray') {
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        const c = Math.max(0, Math.min(255, Math.round((l - 135) * 1.28 + 150)));
        d[i] = d[i + 1] = d[i + 2] = c;
      } else if (filter === 'bw') {
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        // Soft threshold preserves thin strokes & handwriting without jagged halos
        const v = l >= 188 ? 255 : l <= 105 ? 0 : Math.round(((l - 105) / 83) * 255);
        d[i] = d[i + 1] = d[i + 2] = v;
      } else if (filter === 'magic') {
        // White paper flat & bright, ink dark & crisp, stamps/signatures remain colorful!
        r = r > 225 ? 255 : Math.max(0, Math.min(255, (r - 125) * 1.22 + 132));
        g = g > 225 ? 255 : Math.max(0, Math.min(255, (g - 125) * 1.22 + 132));
        b = b > 225 ? 255 : Math.max(0, Math.min(255, (b - 125) * 1.22 + 132));
        d[i] = Math.round(r);
        d[i + 1] = Math.round(g);
        d[i + 2] = Math.round(b);
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  if (filter === 'magic' || filter === 'gray') {
    sharpenCanvas(canvas, 0.38);
  }
  return canvas;
}

/** Capture the current video frame as a crisp high-res JPEG blob. */
export async function captureFrame(video, { crop = true, filter = 'original', maxWidth = 2560 } = {}) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) throw new Error('no-frame');
  const scale = Math.min(1, maxWidth / Math.max(vw, vh));
  const canvas = makeCanvas(vw * scale, vh * scale);
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  const result = crop ? cropToDocument(canvas) : canvas;
  enhanceDocumentCanvas(result, filter);
  return canvasToBlob(result, 'image/jpeg', 0.95);
}

function decodeImage(file) {
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(file).catch(() => decodeWithElement(file));
  }
  return decodeWithElement(file);
}

function decodeWithElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('image'));
    };
    image.src = url;
  });
}

/** Turn a photo picked from the gallery / camera app into a cropped JPEG blob. */
export async function processImageFile(file, { crop = true, filter = 'original', maxWidth = MAX_WIDTH } = {}) {
  const source = await decodeImage(file);
  const width = source.width;
  const height = source.height;
  if (!width || !height) throw new Error('image');
  const scale = Math.min(1, maxWidth / Math.max(width, height));
  const canvas = makeCanvas(width * scale, height * scale);
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
  source.close?.();
  const result = crop ? cropToDocument(canvas) : canvas;
  enhanceDocumentCanvas(result, filter);
  return canvasToBlob(result, 'image/jpeg', 0.92);
}
