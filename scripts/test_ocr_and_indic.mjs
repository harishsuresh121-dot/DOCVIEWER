import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { recognizeImageOffline } from '../src/docviewer/offlineOcr.js';

const require = createRequire(import.meta.url);
import vm from 'node:vm';
const corePath = path.join(process.cwd(), 'public', 'ocr', 'tesseract-core-simd.js');
const coreCode = fs.readFileSync(corePath, 'utf8');
const ctx = {
  require,
  __dirname: path.dirname(corePath),
  __filename: corePath,
  process,
  console,
  Buffer,
  URL,
  WebAssembly,
  setTimeout,
  clearTimeout,
  performance,
  TextDecoder,
  TextEncoder,
  Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array,
};
ctx.globalThis = ctx;
const TesseractCore = vm.runInNewContext(`${coreCode}\nTesseractCore;`, ctx);
const wasmBinary = new Uint8Array(fs.readFileSync(path.join(process.cwd(), 'public', 'ocr', 'tesseract-core-simd.wasm')));
const modelLoader = (code) => new Uint8Array(fs.readFileSync(path.join(process.cwd(), 'public', 'ocr', 'tessdata', `${code}.traineddata`)));

const SCRATCH = 'C:\\Users\\HARISH S\\.gemini\\antigravity\\brain\\1126363c-bebf-4c60-8ae9-d285ee26ebee\\scratch\\ocr_test';

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1]
        : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}

function wordErrorRate(expected, actual) {
  const a = expected.trim().split(/\s+/).filter(Boolean);
  const b = actual.trim().split(/\s+/).filter(Boolean);
  return levenshtein(a, b) / Math.max(1, a.length);
}

const results = [];
for (const testCase of [
  { file: 'eng.png', lang: 'eng', expected: 'DOCVIEWER OCR TEST 2026' },
  { file: 'tam.png', lang: 'tam', expected: 'வணக்கம் உலகம்' },
]) {
  const imgBytes = new Uint8Array(fs.readFileSync(path.join(SCRATCH, testCase.file)));
  const res = await recognizeImageOffline(imgBytes, {
    lang: testCase.lang,
    coreFactory: TesseractCore,
    wasmBinary,
    modelLoader,
  });
  const got = res.text.replace(/\s+/g, ' ').trim();
  const exp = testCase.expected;
  const charDist = levenshtein(exp, got);
  const cer = ((charDist / Math.max(1, exp.length)) * 100).toFixed(2);
  const charAcc = Math.max(0, 100 - Number(cer)).toFixed(2);
  const wer = wordErrorRate(exp, got);
  const wordAcc = Math.max(0, (1 - wer) * 100).toFixed(2);
  const passed = Number(charAcc) >= 98 && Number(wordAcc) >= 98;
  results.push({ lang: testCase.lang, passed, charAccuracy: Number(charAcc), wordAccuracy: Number(wordAcc), cer: Number(cer), wer: Number((wer * 100).toFixed(2)) });
  console.log(`[${passed ? 'PASSED' : 'FAILED'} OCR ${testCase.lang}] expected="${exp}" got="${got}" conf=${res.confidence}% charAccuracy=${charAcc}% CER=${cer}% wordAccuracy=${wordAcc}% WER=${(wer * 100).toFixed(2)}% time=${res.durationMs}ms`);
}

if (results.some((result) => !result.passed)) {
  process.exitCode = 1;
}
