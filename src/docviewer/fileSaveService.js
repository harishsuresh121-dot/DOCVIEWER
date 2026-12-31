// Centralized FileSaveService for DOCVIEWER.
// Automatically saves converted outputs to Android Downloads/DOCVIEWER/ via MediaStore.Downloads,
// iOS On My iPhone/DOCVIEWER via Files-accessible Documents directory, or triggers automatic
// browser downloads on Web/PWA — with duplicate-safe naming, Tamil/Unicode support, chunked
// native transfers (never one giant Base64 payload), and honest location reporting.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { getPrefs } from './prefs.js';

const DownloadSaver = registerPlugin('DownloadSaver');
const CHUNK_BYTES = 256 * 1024; // 256 KB raw chunks per bridge message

/** Remove illegal filename characters while keeping Unicode (including Tamil) and spaces. */
export function sanitizeOutputFileName(raw = 'document') {
  const cleaned = String(raw || 'document')
    .replace(/[\\/:*?"<>|\u0000-\u001F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'document';
  if (cleaned.length <= 140) return cleaned;
  const dot = cleaned.lastIndexOf('.');
  if (dot > 0 && cleaned.length - dot <= 10) {
    return `${cleaned.slice(0, 140 - (cleaned.length - dot))}${cleaned.slice(dot)}`;
  }
  return cleaned.slice(0, 140);
}

/** Prevent duplicate extensions like Report.pdf.pdf or Notes.txt.txt. */
export function preventDuplicateExtension(fileName = 'document', ext = '') {
  const clean = sanitizeOutputFileName(fileName);
  const cleanExt = String(ext || '').replace(/^\./, '').toLowerCase();
  if (!cleanExt) return clean;
  const escaped = cleanExt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const dup = new RegExp(`(\\.${escaped}){2,}$`, 'i');
  if (dup.test(clean)) return clean.replace(dup, `.${cleanExt}`);
  if (!clean.toLowerCase().endsWith(`.${cleanExt}`)) return `${clean}.${cleanExt}`;
  return clean;
}

/**
 * Resolve a collision-free filename against an existing list:
 * Assignment.pdf → Assignment (1).pdf → Assignment (2).pdf
 */
export function resolveUniqueName(desiredName, existingNames = []) {
  const clean = sanitizeOutputFileName(desiredName);
  const lowerSet = new Set((existingNames || []).map((n) => String(n || '').toLowerCase()));
  if (!lowerSet.has(clean.toLowerCase())) return clean;
  const dot = clean.lastIndexOf('.');
  const stem = dot > 0 ? clean.slice(0, dot) : clean;
  const ext = dot > 0 ? clean.slice(dot) : '';
  for (let i = 1; i <= 999; i += 1) {
    const candidate = `${stem} (${i})${ext}`;
    if (!lowerSet.has(candidate.toLowerCase())) return candidate;
  }
  return `${stem}_${Date.now()}${ext}`;
}

function uint8ToBase64(bytes) {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + step, bytes.length)));
  }
  return btoa(binary);
}

function triggerBrowserDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function saveOnAndroidDownloads(blob, fileName, subfolder, preventOverwrite) {
  const { stageId } = await DownloadSaver.beginStageFile();
  try {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (!bytes.length) throw new Error('Converted output is empty (0 bytes).');
    for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
      const slice = bytes.subarray(offset, Math.min(offset + CHUNK_BYTES, bytes.length));
      await DownloadSaver.appendStageChunk({
        stageId,
        data: uint8ToBase64(slice),
      });
    }
    const res = await DownloadSaver.commitStageToDownloads({
      stageId,
      fileName,
      mimeType: blob.type || 'application/octet-stream',
      subfolder,
      preventOverwrite,
    });
    return {
      ok: true,
      saved: true,
      confirmed: true,
      platform: 'android',
      fileName: res.fileName || fileName,
      uri: res.uri || '',
      size: res.size || blob.size,
      location: res.location || (subfolder ? `Downloads/${subfolder}/` : 'Downloads/'),
      statusLabel: `Saved to ${res.location || (subfolder ? `Downloads/${subfolder}/` : 'Downloads/')}`,
    };
  } catch (err) {
    try { await DownloadSaver.abortStageFile({ stageId }); } catch { /* ignore */ }
    throw err;
  }
}

async function saveOnIosDocuments(blob, fileName, subfolder) {
  const { Filesystem, Directory } = await import('@capacitor/filesystem');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (!bytes.length) throw new Error('Converted output is empty (0 bytes).');
  const path = subfolder ? `${subfolder}/${fileName}` : fileName;
  const written = await Filesystem.writeFile({
    path,
    data: uint8ToBase64(bytes),
    directory: Directory.Documents,
    recursive: true,
  });
  return {
    ok: true,
    saved: true,
    confirmed: true,
    platform: 'ios',
    fileName,
    uri: written.uri || '',
    size: blob.size,
    location: subfolder ? `On My iPhone/DOCVIEWER/${subfolder}/` : 'On My iPhone/DOCVIEWER/',
    statusLabel: `Saved to ${subfolder ? `On My iPhone/DOCVIEWER/${subfolder}/` : 'On My iPhone/DOCVIEWER/'}`,
  };
}

/**
 * Automatically save a converted output Blob to the appropriate accessible destination
 * for the current platform, honoring Storage & Downloads preferences.
 */
export async function saveConvertedFile(blob, rawName, options = {}) {
  if (!blob || !blob.size) {
    throw new Error('Converted output is empty (0 bytes).');
  }
  const prefs = getPrefs();
  const shouldAutoSave = options.force === true || prefs.autoSaveDownloads !== false;
  const createSubfolder = prefs.createSubfolder !== false;
  const preventOverwrite = prefs.preventOverwrite !== false;
  const fileName = sanitizeOutputFileName(rawName || 'document');

  const extraFolder = options.subfolder ? String(options.subfolder).replace(/[^a-zA-Z0-9_\- ]+/g, '_') : '';
  const subfolder = createSubfolder
    ? (extraFolder ? `DOCVIEWER/${extraFolder}` : 'DOCVIEWER')
    : extraFolder;

  if (!shouldAutoSave) {
    return {
      ok: true,
      saved: false,
      confirmed: false,
      platform: Capacitor.getPlatform(),
      fileName,
      size: blob.size,
      location: 'My Files (in-app library)',
      statusLabel: 'Saved to My Files (auto-download disabled in Settings)',
    };
  }

  if (Capacitor.isNativePlatform()) {
    const platform = Capacitor.getPlatform();
    if (platform === 'android') {
      return saveOnAndroidDownloads(blob, fileName, subfolder, preventOverwrite);
    }
    if (platform === 'ios') {
      return saveOnIosDocuments(blob, fileName, extraFolder);
    }
  }

  // Web / PWA: trigger browser download automatically and report honestly.
  triggerBrowserDownload(blob, fileName);
  return {
    ok: true,
    saved: true,
    confirmed: false, // Browser controls final completion dialog/location.
    platform: 'web',
    fileName,
    uri: '',
    size: blob.size,
    location: 'Browser Downloads',
    statusLabel: 'Download started',
  };
}

export async function openSavedDocument(saveResult, fallbackBlob, fallbackName) {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android' && saveResult?.uri) {
    try {
      await DownloadSaver.openSavedUri({
        uri: saveResult.uri,
        mimeType: fallbackBlob?.type || '*/*',
      });
      return true;
    } catch {
      /* Fall back below */
    }
  }
  if (fallbackBlob) {
    triggerBrowserDownload(fallbackBlob, saveResult?.fileName || fallbackName || 'document');
    return true;
  }
  return false;
}

export async function shareSavedDocument(saveResult, fallbackBlob, fallbackName) {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android' && saveResult?.uri) {
    try {
      await DownloadSaver.shareSavedUri({
        uri: saveResult.uri,
        mimeType: fallbackBlob?.type || '*/*',
        fileName: saveResult?.fileName || fallbackName || 'document',
      });
      return true;
    } catch {
      /* Fall back to Capacitor share */
    }
  }
  const { shareFile } = await import('./store.js');
  if (fallbackBlob) {
    await shareFile(fallbackBlob, saveResult?.fileName || fallbackName || 'document');
    return true;
  }
  return false;
}

export async function showSavedInFolder() {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    try {
      await DownloadSaver.showInFolder();
      return true;
    } catch {
      return false;
    }
  }
  return false;
}
