// Pure, testable OCR preprocessing helpers (no DOM required).
// Pipeline: grayscale -> shadow/illumination normalization -> percentile contrast
// stretch -> optional Sauvola adaptive threshold. Skew estimation is separate so it
// can run on a downscaled preview before rotating the canvas.

export const OCR_RESOLUTION = { minDimension: 1200, maxDimension: 3200, maxUpscale: 2 };

export function computeOcrResize(width, height, opts = {}) {
  const { minDimension = OCR_RESOLUTION.minDimension, maxDimension = OCR_RESOLUTION.maxDimension, maxUpscale = OCR_RESOLUTION.maxUpscale } = opts;
  const w = Math.max(1, Number(width) || 1);
  const h = Math.max(1, Number(height) || 1);
  const longest = Math.max(w, h);
  const shortest = Math.min(w, h);
  let ratio = Math.min(1, maxDimension / longest);
  if (longest < minDimension) {
    ratio = Math.min(maxUpscale, Math.max(ratio, minDimension / shortest, 1));
    ratio = Math.min(ratio, maxDimension / longest);
  }
  return {
    width: Math.max(1, Math.round(w * ratio)),
    height: Math.max(1, Math.round(h * ratio)),
    ratio,
    upscaled: ratio > 1.001,
  };
}

export function toGrayscale(rgba, width, height) {
  const gray = new Uint8ClampedArray(width * height);
  for (let i = 0, p = 0; i < gray.length; i += 1, p += 4) {
    gray[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
  }
  return gray;
}

/** Local background via integral image; returns Uint8ClampedArray of local mean. */
export function localMean(gray, width, height, radius) {
  const r = Math.max(1, Math.min(radius, Math.min(width, height) >>> 1));
  const stride = width + 1;
  const integral = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let rowSum = 0;
    for (let x = 0; x < width; x += 1) {
      rowSum += gray[y * width + x];
      integral[(y + 1) * stride + (x + 1)] = integral[y * stride + (x + 1)] + rowSum;
    }
  }
  const out = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(height - 1, y + r);
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(width - 1, x + r);
      const sum = integral[(y1 + 1) * stride + (x1 + 1)] - integral[y0 * stride + (x1 + 1)] - integral[(y1 + 1) * stride + x0] + integral[y0 * stride + x0];
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      out[y * width + x] = Math.round(sum / area);
    }
  }
  return out;
}

/** Remove smooth illumination gradients / shadows by dividing by estimated background. */
export function normalizeIllumination(gray, width, height, radius = null) {
  const r = radius || Math.max(8, Math.round(Math.min(width, height) / 24));
  const bg = localMean(gray, width, height, r);
  const out = new Uint8ClampedArray(gray.length);
  for (let i = 0; i < gray.length; i += 1) {
    const b = Math.max(24, bg[i]);
    // Preserve dark ink while lifting shadowed paper toward white.
    out[i] = Math.min(255, Math.max(0, Math.round((gray[i] * 255) / b)));
  }
  return out;
}

export function percentileContrast(gray, lowPct = 0.01, highPct = 0.01) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i += 1) hist[gray[i]] += 1;
  const total = gray.length || 1;
  let lo = 0;
  let acc = 0;
  const loTarget = total * lowPct;
  while (lo < 255 && acc < loTarget) { acc += hist[lo]; lo += 1; }
  let hi = 255;
  acc = 0;
  const hiTarget = total * highPct;
  while (hi > lo + 16 && acc < hiTarget) { acc += hist[hi]; hi -= 1; }
  const span = Math.max(1, hi - lo);
  const out = new Uint8ClampedArray(gray.length);
  for (let i = 0; i < gray.length; i += 1) {
    const v = gray[i];
    out[i] = v <= lo ? 0 : v >= hi ? 255 : Math.round(((v - lo) * 255) / span);
  }
  return { gray: out, lo, hi };
}

/** Sauvola-style local adaptive threshold; returns 0/255 gray array. */
export function adaptiveThreshold(gray, width, height, { radius = null, k = 0.2 } = {}) {
  const r = radius || Math.max(8, Math.round(Math.min(width, height) / 32));
  const stride = width + 1;
  const sum = new Float64Array(stride * (height + 1));
  const sq = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let rs = 0;
    let rq = 0;
    for (let x = 0; x < width; x += 1) {
      const v = gray[y * width + x];
      rs += v;
      rq += v * v;
      sum[(y + 1) * stride + (x + 1)] = sum[y * stride + (x + 1)] + rs;
      sq[(y + 1) * stride + (x + 1)] = sq[y * stride + (x + 1)] + rq;
    }
  }
  const out = new Uint8ClampedArray(gray.length);
  const rect = (arr, x0, y0, x1, y1) => arr[(y1 + 1) * stride + (x1 + 1)] - arr[y0 * stride + (x1 + 1)] - arr[(y1 + 1) * stride + x0] + arr[y0 * stride + x0];
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(height - 1, y + r);
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(width - 1, x + r);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const mean = rect(sum, x0, y0, x1, y1) / area;
      const variance = Math.max(0, rect(sq, x0, y0, x1, y1) / area - mean * mean);
      const std = Math.sqrt(variance);
      const threshold = mean * (1 + k * (std / 128 - 1));
      out[y * width + x] = gray[y * width + x] > threshold ? 255 : 0;
    }
  }
  return out;
}

/**
 * Estimate document skew (-maxAngle..+maxAngle degrees) using horizontal projection
 * profile variance on a downscaled binarized copy. Returns 0 when the page is already
 * straight or has too little ink to judge reliably.
 */
export function estimateSkewAngle(gray, width, height, { maxAngle = 6, sampleWidth = 480 } = {}) {
  if (!gray || width < 24 || height < 24) return { angle: 0, confidence: 0 };
  const step = Math.max(1, Math.floor(Math.max(width, height) / sampleWidth));
  const sw = Math.max(8, Math.floor(width / step));
  const sh = Math.max(8, Math.floor(height / step));
  const small = new Uint8ClampedArray(sw * sh);
  const hist = new Uint32Array(256);
  for (let y = 0; y < sh; y += 1) {
    for (let x = 0; x < sw; x += 1) {
      const v = gray[Math.min(height - 1, y * step) * width + Math.min(width - 1, x * step)];
      small[y * sw + x] = v;
      hist[v] += 1;
    }
  }
  // Otsu threshold
  const total = sw * sh;
  let sumAll = 0;
  for (let i = 0; i < 256; i += 1) sumAll += i * hist[i];
  let sumB = 0, wB = 0, bestVar = -1, threshold = 128;
  for (let i = 0; i < 256; i += 1) {
    wB += hist[i];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += i * hist[i];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const v = wB * wF * (mB - mF) * (mB - mF);
    if (v > bestVar) { bestVar = v; threshold = i; }
  }
  const ink = [];
  for (let y = 0; y < sh; y += 1) {
    for (let x = 0; x < sw; x += 1) {
      if (small[y * sw + x] < threshold) ink.push(x - sw / 2, y - sh / 2);
    }
  }
  const inkCount = ink.length / 2;
  if (inkCount < 40 || inkCount > total * 0.6) return { angle: 0, confidence: 0 };
  const offset = Math.ceil(sh / 2) + Math.ceil(sw * 0.12) + 2;
  const rows = new Int32Array(offset * 2 + 4);
  const scoreAt = (deg) => {
    const rad = (deg * Math.PI) / 180;
    const sin = Math.sin(rad);
    const cos = Math.cos(rad);
    rows.fill(0);
    for (let i = 0; i < ink.length; i += 2) {
      const dx = ink[i];
      const dy = ink[i + 1];
      // Project rotated points onto the horizontal axis; aligned text rows maximize sum of squares.
      const row = Math.round(dx * sin + dy * cos + offset);
      if (row >= 0 && row < rows.length) rows[row] += 1;
    }
    let score = 0;
    for (let r = 0; r < rows.length; r += 1) score += rows[r] * rows[r];
    return score;
  };
  const uprightScore = scoreAt(0);
  let bestAngle = 0;
  let bestScore = uprightScore;
  for (let deg = -maxAngle; deg <= maxAngle; deg += 1) {
    if (deg === 0) continue;
    const score = scoreAt(deg);
    if (score > bestScore) { bestScore = score; bestAngle = deg; }
  }
  // Require a clear improvement over upright before rotating.
  if (bestAngle === 0 || uprightScore <= 0 || bestScore < uprightScore * 1.03) {
    return { angle: 0, confidence: 0 };
  }
  // Refine to 0.5 degree steps around the best integer angle.
  let refined = bestAngle;
  let refinedScore = bestScore;
  for (const delta of [-0.5, 0.5]) {
    const deg = bestAngle + delta;
    if (Math.abs(deg) > maxAngle) continue;
    const score = scoreAt(deg);
    if (score > refinedScore) { refinedScore = score; refined = deg; }
  }
  const confidence = Math.min(1, (refinedScore - uprightScore) / Math.max(1, uprightScore));
  return { angle: Math.abs(refined) < 0.75 ? 0 : refined, confidence };
}

/**
 * Apply the full preprocessing pipeline to an RGBA buffer. Returns new pixel data
 * (does not mutate input) plus telemetry used by tests and UI diagnostics.
 */
export function preprocessImageData(rgba, width, height, options = {}) {
  const {
    shadowRemoval = true,
    adaptive = false,
    contrast = true,
    despeckle = false,
  } = options;
  let gray = toGrayscale(rgba, width, height);
  if (shadowRemoval) gray = normalizeIllumination(gray, width, height);
  if (contrast) gray = percentileContrast(gray).gray;
  if (adaptive) gray = adaptiveThreshold(gray, width, height);
  if (despeckle) {
    // Remove isolated single-pixel noise (3x3 majority) without touching strokes.
    const copy = new Uint8ClampedArray(gray);
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const i = y * width + x;
        const dark = copy[i] < 128;
        let neighbors = 0;
        for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
          if (dx || dy) neighbors += copy[i + dy * width + dx] < 128 ? 1 : 0;
        }
        if (dark && neighbors === 0) gray[i] = 255;
        else if (!dark && neighbors === 8) gray[i] = 0;
      }
    }
  }
  const out = new Uint8ClampedArray(rgba.length);
  for (let i = 0, p = 0; i < gray.length; i += 1, p += 4) {
    out[p] = out[p + 1] = out[p + 2] = gray[i];
    out[p + 3] = 255;
  }
  return { data: out, width, height };
}
