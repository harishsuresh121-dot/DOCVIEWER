// Cross-platform bridge for native "Open With" / Share / Multi-Share document intents.
// Zero external dependencies; completely safe no-op in regular web browsers.
import { Capacitor, registerPlugin } from '@capacitor/core';

const DocumentIntent = registerPlugin('DocumentIntent');

const MIME_TO_EXT = {
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'text/csv': 'csv',
  'text/comma-separated-values': 'csv',
  'application/csv': 'csv',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/plain': 'txt',
  'application/rtf': 'rtf',
  'text/rtf': 'rtf',
  'text/markdown': 'md',
  'text/x-markdown': 'md',
  'text/html': 'html',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/x-ms-bmp': 'bmp',
};

const EXT_TO_MIME = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  rtf: 'application/rtf',
  md: 'text/markdown',
  html: 'text/html',
  htm: 'text/html',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
};

const SUPPORTED_EXTS = new Set(Object.keys(EXT_TO_MIME));

export const REGISTERED_FORMAT_LABELS = [
  'PDF (.pdf)',
  'Word (.doc, .docx)',
  'Excel (.xls, .xlsx, .csv)',
  'PowerPoint (.ppt, .pptx)',
  'Text (.txt, .rtf, .md, .html)',
  'Images (.jpg, .png, .webp, .gif, .bmp)',
];

/**
 * Infer a real extension from magic-byte hex signature (handles missing extensions or wrong MIME).
 */
export function detectExtensionFromSignature(signatureHex = '', fileName = '', mime = '') {
  const hex = String(signatureHex || '').toLowerCase();
  const cleanName = String(fileName || '').trim();
  const dot = cleanName.lastIndexOf('.');
  const nameExt = dot > 0 ? cleanName.slice(dot + 1).toLowerCase() : '';
  const mimeExt = MIME_TO_EXT[String(mime || '').toLowerCase().split(';')[0].trim()] || '';

  if (hex.startsWith('25504446')) return 'pdf'; // %PDF
  if (hex.startsWith('89504e47')) return 'png'; // PNG
  if (hex.startsWith('ffd8ff')) return 'jpg'; // JPEG
  if (hex.startsWith('47494638')) return 'gif'; // GIF
  if (hex.startsWith('424d')) return 'bmp'; // BMP
  if (hex.startsWith('52494646') && hex.slice(16, 24) === '57454250') return 'webp'; // RIFF....WEBP
  if (hex.startsWith('7b5c727466')) return 'rtf'; // {\rtf

  // ZIP-based OOXML: trust filename or MIME to distinguish docx/xlsx/pptx.
  if (hex.startsWith('504b0304') || hex.startsWith('504b0506')) {
    if (['docx', 'xlsx', 'pptx'].includes(nameExt)) return nameExt;
    if (['docx', 'xlsx', 'pptx'].includes(mimeExt)) return mimeExt;
    return nameExt || mimeExt || '';
  }

  // OLE Compound File (legacy Office .doc / .xls / .ppt).
  if (hex.startsWith('d0cf11e0a1b11ae1')) {
    if (['doc', 'xls', 'ppt'].includes(nameExt)) return nameExt;
    if (['doc', 'xls', 'ppt'].includes(mimeExt)) return mimeExt;
    return nameExt || mimeExt || '';
  }

  if (SUPPORTED_EXTS.has(nameExt)) return nameExt;
  if (SUPPORTED_EXTS.has(mimeExt)) return mimeExt;
  return nameExt || mimeExt || '';
}

/**
 * Normalize an incoming document filename (preserving Unicode / Tamil filenames!)
 * and ensure it carries the validated extension when missing or mislabeled.
 */
export function resolveIncomingFileName(rawName = '', signatureHex = '', mime = '') {
  const baseRaw = String(rawName || 'document').trim() || 'document';
  const ext = detectExtensionFromSignature(signatureHex, baseRaw, mime);
  const dot = baseRaw.lastIndexOf('.');
  const curExt = dot > 0 ? baseRaw.slice(dot + 1).toLowerCase() : '';
  const finalName = ext && curExt !== ext
    ? (curExt && curExt.length <= 5 ? `${baseRaw.slice(0, dot)}.${ext}` : `${baseRaw}.${ext}`)
    : baseRaw;
  const resolvedExt = ext || curExt;
  return {
    name: finalName,
    ext: resolvedExt,
    mime: EXT_TO_MIME[resolvedExt] || mime || 'application/octet-stream',
    supported: SUPPORTED_EXTS.has(resolvedExt),
  };
}

/**
 * Deduplicate incoming batches by fingerprint so activity recreation never re-opens the same intent.
 */
export function createIntentDeduper(limit = 24) {
  const seen = new Set();
  return (batch) => {
    const key = batch?.fingerprint || '';
    if (!key) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    while (seen.size > limit) {
      const oldest = seen.values().next().value;
      seen.delete(oldest);
    }
    return true;
  };
}

/**
 * Stream a staged incoming document directly via fetch() into a File (zero Base64!).
 */
export async function readIncomingAsFile(descriptor) {
  if (!descriptor?.localUrl) {
    throw new Error(descriptor?.error || 'Unable to access this document. Please select the file again.');
  }
  const meta = resolveIncomingFileName(descriptor.name, descriptor.signatureHex, descriptor.mime);
  if (!meta.supported) {
    throw new Error(`This document format (${meta.ext || 'unknown'}) is not supported.`);
  }
  const response = await fetch(descriptor.localUrl);
  if (!response.ok) {
    throw new Error('Unable to access this document. Please select the file again.');
  }
  const blob = await response.blob();
  if (!blob.size) {
    throw new Error('This document is empty (0 bytes).');
  }
  return new File([blob], meta.name, { type: meta.mime });
}

export async function cleanupIncomingTemp(descriptor) {
  if (!descriptor?.cacheName || !Capacitor.isNativePlatform()) return;
  try {
    await DocumentIntent.cleanupIncomingFile({ cacheName: descriptor.cacheName });
  } catch {
    /* Temp cleanup is best-effort; native prunes >24h files automatically. */
  }
}

export async function openSystemAppSettings() {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return false;
  try {
    await DocumentIntent.openAppSettings();
    return true;
  } catch {
    return false;
  }
}

/**
 * Subscribe to cold-start and warm/background native document intents.
 * Returns an unsubscribe function. Safe no-op on web.
 */
export function startIncomingFileListener(onBatch) {
  const dedupe = createIntentDeduper();
  const deliver = (batch) => {
    if (!batch?.items?.length || !dedupe(batch)) return;
    onBatch(batch);
  };

  // Expose hook used by iOS Swift bridge when delivering staged URLs.
  if (typeof window !== 'undefined') {
    window.__dvReceiveIncomingBatch = deliver;
  }

  if (!Capacitor.isNativePlatform()) {
    return () => {
      if (typeof window !== 'undefined' && window.__dvReceiveIncomingBatch === deliver) {
        delete window.__dvReceiveIncomingBatch;
      }
    };
  }

  let listenerHandle = null;
  let cancelled = false;

  (async () => {
    try {
      listenerHandle = await DocumentIntent.addListener('incomingDocuments', deliver);
      if (cancelled) {
        listenerHandle?.remove?.();
        return;
      }
      const res = await DocumentIntent.consumePendingIntents();
      if (!cancelled && Array.isArray(res?.batches)) {
        for (const batch of res.batches) deliver(batch);
      }
    } catch {
      /* Plugin unavailable on unsupported platforms. */
    }
  })();

  return () => {
    cancelled = true;
    listenerHandle?.remove?.();
    if (typeof window !== 'undefined' && window.__dvReceiveIncomingBatch === deliver) {
      delete window.__dvReceiveIncomingBatch;
    }
  };
}
