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
    const modelBytes = await fetchModelBytes(code, modelLoader);
    tess.FS.writeFile(`${tessDir}/${code}.traineddata`, modelBytes);
  }

  let imageBytes;
  if (typeof HTMLCanvasElement !== 'undefined' && input instanceof HTMLCanvasElement) {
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
    };
  } finally {
    try { api.End(); } catch { /* noop */ }
    try { tess.destroy(api); } catch { /* noop */ }
    try { tess.FS.unlink(imgPath); } catch { /* noop */ }
  }
}

export function clearOcrModelCache() {
  loadedLangData.clear();
}
