// Genuine 100% offline OCR engine powered by official Apache-2.0
// Tesseract SIMD WASM (/ocr/tesseract-core-simd.js + .wasm) and local
// tessdata_fast language models (/ocr/tessdata/eng.traineddata, tam.traineddata).
// Zero external APIs, zero document uploads, zero npm tesseract.js dependency required.

const OCR_ASSETS = {
  scriptUrl: '/ocr/tesseract-core-simd.js',
  wasmUrl: '/ocr/tesseract-core-simd.wasm',
  models: {
    eng: '/ocr/tessdata/eng.traineddata',
    tam: '/ocr/tessdata/tam.traineddata',
  },
};

export const SUPPORTED_OCR_LANGS = [
  { code: 'eng', label: 'English', bundled: true, sizeBytes: 4113088 },
  { code: 'tam', label: 'Tamil (தமிழ்)', bundled: true, sizeBytes: 3237963 },
  { code: 'eng+tam', label: 'English + Tamil', bundled: true, sizeBytes: 7351051 },
];

let tessCorePromise = null;
const loadedLangData = new Map();
const mountedLangs = new Set();
import { computeOcrResize, preprocessImageData, estimateSkewAngle } from './ocrPreprocess.js';
export { computeOcrResize, preprocessImageData, estimateSkewAngle };

/**
 * Offline preprocessing pipeline for OCR:
 * grayscale -> shadow/illumination normalization -> percentile contrast stretch
 * (optional Sauvola adaptive threshold) -> small-angle deskew.
 * Safe no-op if a 2D canvas context is unavailable. Telemetry is attached as
 * canvas.__ocrPreprocess for diagnostics/tests.
 */
export function preprocessCanvasForOcr(canvas, options = {}) {
  if (!canvas || typeof canvas.getContext !== 'function') return canvas;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || !canvas.width || !canvas.height) return canvas;
  const w = canvas.width;
  const h = canvas.height;
  const img = ctx.getImageData(0, 0, w, h);
  const gray = new Uint8ClampedArray(w * h);
  for (let i = 0, p = 0; i < gray.length; i += 1, p += 4) {
    gray[i] = (img.data[p] * 77 + img.data[p + 1] * 150 + img.data[p + 2] * 29) >> 8;
  }
  const skewInfo = options.deskew === false ? { angle: 0, confidence: 0 } : estimateSkewAngle(gray, w, h);
  const processed = preprocessImageData(img.data, w, h, {
    shadowRemoval: options.shadowRemoval !== false,
    contrast: options.contrast !== false,
    adaptive: Boolean(options.adaptive),
    despeckle: Boolean(options.despeckle),
  });
  ctx.putImageData(new ImageData(new Uint8ClampedArray(processed.data), w, h), 0, 0);

  // Deskew only when the projection has a strong, unambiguous signal; a false
  // rotation hurts clean scans more than a small residual skew.
  const skewAngle = Math.abs(skewInfo.angle) >= 1 && skewInfo.confidence >= 0.15 ? skewInfo.angle : 0;
  let rotationMs = 0;
  if (skewAngle && typeof document !== 'undefined') {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const rad = (skewAngle * Math.PI) / 180;
    const cos = Math.abs(Math.cos(rad));
    const sin = Math.abs(Math.sin(rad));
    const nw = Math.ceil(w * cos + h * sin);
    const nh = Math.ceil(w * sin + h * cos);
    const tmp = document.createElement('canvas');
    tmp.width = nw;
    tmp.height = nh;
    const tctx = tmp.getContext('2d');
    if (tctx) {
      tctx.fillStyle = '#ffffff';
      tctx.fillRect(0, 0, nw, nh);
      tctx.translate(nw / 2, nh / 2);
      tctx.rotate(rad);
      tctx.drawImage(canvas, -w / 2, -h / 2);
      canvas.width = nw;
      canvas.height = nh;
      const out = canvas.getContext('2d', { willReadFrequently: true });
      out.fillStyle = '#ffffff';
      out.fillRect(0, 0, nw, nh);
      out.drawImage(tmp, 0, 0);
      tmp.width = tmp.height = 0;
    }
    rotationMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
  }
  canvas.__ocrPreprocess = {
    skewAngle,
    skewConfidence: Number(skewInfo.confidence.toFixed(3)),
    rotationMs,
    shadowRemoved: options.shadowRemoval !== false,
    adaptiveThreshold: Boolean(options.adaptive),
    contrastStretched: options.contrast !== false,
  };
  return canvas;
}

function loadScriptTag(url) {
  return new Promise((resolve, reject) => {
    if (typeof globalThis.TesseractCore === 'function') return resolve(globalThis.TesseractCore);
    if (typeof document === 'undefined') return reject(new Error('Script loader unavailable in this environment.'));
    const existing = document.querySelector(`script[data-ocr-src="${url}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(globalThis.TesseractCore), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load offline OCR core script.')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = url;
    script.dataset.ocrSrc = url;
    script.onload = () => (typeof globalThis.TesseractCore === 'function'
      ? resolve(globalThis.TesseractCore)
      : reject(new Error('TesseractCore failed to initialize.')));
    script.onerror = () => reject(new Error('Failed to load offline OCR core script.'));
    document.head.appendChild(script);
  });
}

export async function initTesseractCore(options = {}) {
  if (tessCorePromise && !options.forceReload) return tessCorePromise;
  tessCorePromise = (async () => {
    let factory = options.coreFactory || null;
    if (!factory) factory = await loadScriptTag(options.scriptUrl || OCR_ASSETS.scriptUrl);
    const args = {};
    if (options.wasmBinary) {
      args.wasmBinary = options.wasmBinary instanceof Uint8Array ? options.wasmBinary : new Uint8Array(options.wasmBinary);
    } else {
      args.locateFile = (f) => (f.endsWith('.wasm') ? (options.wasmUrl || OCR_ASSETS.wasmUrl) : f);
    }
    return factory(args);
  })();
  return tessCorePromise;
}

async function fetchModelBytes(langCode, modelLoader = null) {
  if (loadedLangData.has(langCode)) return loadedLangData.get(langCode);
  let bytes;
  if (typeof modelLoader === 'function') {
    bytes = await modelLoader(langCode);
  } else {
    const url = OCR_ASSETS.models[langCode];
    if (!url) throw new Error(`Offline OCR model "${langCode}" is not bundled.`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Could not load offline OCR model "${langCode}" (HTTP ${res.status}).`);
    bytes = new Uint8Array(await res.arrayBuffer());
  }
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  loadedLangData.set(langCode, arr);
  return arr;
}

/** Probe actual local availability of OCR WASM & language models (HEAD/GET check). */
export async function checkOfflineOcrStatus() {
  try {
    const checks = await Promise.all([
      fetch(OCR_ASSETS.wasmUrl, { method: 'HEAD' }).then((r) => r.ok).catch(() => false),
      fetch(OCR_ASSETS.models.eng, { method: 'HEAD' }).then((r) => r.ok).catch(() => false),
      fetch(OCR_ASSETS.models.tam, { method: 'HEAD' }).then((r) => r.ok).catch(() => false),
    ]);
    return {
      coreReady: checks[0],
      engReady: checks[1],
      tamReady: checks[2],
      ready: checks[0] && checks[1] && checks[2],
    };
  } catch {
    return { coreReady: false, engReady: false, tamReady: false, ready: false };
  }
}

/**
 * Run genuine 100% offline LSTM OCR on an RGBA/PNG/JPEG image buffer or HTMLCanvasElement.
 * @param {HTMLCanvasElement|Uint8Array|ArrayBuffer} input
 * @param {{ lang?: 'eng'|'tam'|'eng+tam', coreFactory?: Function, wasmBinary?: Uint8Array, modelLoader?: Function, onProgress?: Function }} options
 */
export async function recognizeImageOffline(input, options = {}) {
  const {
    lang = 'eng',
    coreFactory = null,
    wasmBinary = null,
    modelLoader = null,
    onProgress = () => {},
  } = options;
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const langCodes = String(lang || 'eng').split('+').map((s) => s.trim()).filter(Boolean);
  for (const code of langCodes) {
    if (!OCR_ASSETS.models[code] && typeof modelLoader !== 'function') {
      throw new Error(`OCR language "${code}" is not bundled offline. Available: eng, tam.`);
    }
  }

  onProgress(1, 4, 'Loading offline OCR engine...');
  const tess = await initTesseractCore({ coreFactory, wasmBinary });

  onProgress(2, 4, 'Loading local language model(s)...');
  const tessDir = '/tessdata';
  try { tess.FS.mkdir(tessDir); } catch { /* already exists */ }
  for (const code of langCodes) {
    const targetPath = `${tessDir}/${code}.traineddata`;
    if (mountedLangs.has(code) && !modelLoader) {
      continue;
    }
    const modelBytes = await fetchModelBytes(code, modelLoader);
    tess.FS.writeFile(targetPath, modelBytes);
    if (!modelLoader) mountedLangs.add(code);
  }

  let imageBytes;
  if (typeof HTMLCanvasElement !== 'undefined' && input instanceof HTMLCanvasElement) {
    if (options.preprocess !== false) preprocessCanvasForOcr(input, options.preprocessOptions || {});
    const blob = await new Promise((resolve, reject) => {
      input.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode canvas for OCR.'))), 'image/png');
    });
    imageBytes = new Uint8Array(await blob.arrayBuffer());
  } else {
    imageBytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  }
  if (!imageBytes?.byteLength) throw new Error('Image buffer is empty.');

  const imgPath = '/input';
  tess.FS.writeFile(imgPath, imageBytes);

  const api = new tess.TessBaseAPI();
  try {
    onProgress(3, 4, 'Recognizing text locally...');
    const rc = api.Init(tessDir, langCodes.join('+'), 1 /* OEM_LSTM_ONLY */);
    if (rc !== 0) throw new Error(`Tesseract Init failed (code ${rc}).`);
    // PSM_AUTO = 3
    api.SetPageSegMode(3);
    const imgRc = api.SetImageFile(imgPath);
    if (imgRc === false) {
      throw new Error('Could not decode image for OCR.');
    }
    api.Recognize(0);
    // Strip invisible zero-width joiners/non-joiners Tesseract sometimes emits after Tamil pulli (்).
    const text = String(api.GetUTF8Text() || '')
      .replace(/[\u200B\u200C\u200D\uFEFF]/g, '')
      .trim();
    const confidence = Number(api.MeanTextConf?.() ?? 0);
    const durationMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - started);
    onProgress(4, 4, 'Complete');
    return {
      text,
      confidence,
      language: langCodes.join('+'),
      durationMs,
      offline: true,
      preprocess: input?.__ocrPreprocess || null,
    };
  } finally {
    try { api.End(); } catch { /* noop */ }
    try { tess.destroy(api); } catch { /* noop */ }
    try { tess.FS.unlink(imgPath); } catch { /* noop */ }
  }
}

export function clearOcrModelCache() {
  loadedLangData.clear();
  mountedLangs.clear();
}

export async function releaseOcrEngine() {
  const prev = tessCorePromise;
  clearOcrModelCache();
  tessCorePromise = null;
  if (prev) {
    try {
      const tess = await prev;
      for (const code of ['eng', 'tam']) {
        try { tess.FS.unlink(`/tessdata/${code}.traineddata`); } catch { /* noop */ }
      }
    } catch { /* noop */ }
  }
}
