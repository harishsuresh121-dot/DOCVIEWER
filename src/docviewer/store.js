import { Capacitor } from '@capacitor/core';
import { getLang, translate } from './i18n';

const DB_NAME = 'docviewer-db';
const DB_VERSION = 2;
let connection;

function openDb() {
  if (connection) return connection;
  connection = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('trash')) db.createObjectStore('trash', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('folders')) db.createObjectStore('folders', { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return connection;
}

function getAll(store) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const request = db.transaction(store).objectStore(store).getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      }),
  );
}

function put(store, value) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).put(value);
        tx.oncomplete = () => resolve(value);
        tx.onerror = () => reject(tx.error);
      }),
  );
}

function remove(store, id) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      }),
  );
}

function clear(store) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      }),
  );
}

export const loadFiles = () => getAll('files');
export const loadTrash = () => getAll('trash');
export const loadFolders = () => getAll('folders');
export const saveFile = (file) => put('files', file);
export const deleteFile = (id) => remove('files', id);
export const saveTrash = (file) => put('trash', file);
export const deleteTrash = (id) => remove('trash', id);
export const emptyTrashStore = () => clear('trash');
export const saveFolder = (folder) => put('folders', folder);
export const deleteFolderRecord = (id) => remove('folders', id);

export const TYPE_BY_EXT = {
  pdf: 'pdf',
  doc: 'word',
  docx: 'word',
  xls: 'excel',
  xlsx: 'excel',
  csv: 'excel',
  ppt: 'ppt',
  pptx: 'ppt',
  txt: 'txt',
  md: 'txt',
  html: 'txt',
  htm: 'txt',
  rtf: 'txt',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  webp: 'image',
  gif: 'image',
  bmp: 'image',
};

export const TYPE_LABEL = {
  pdf: 'PDF',
  word: 'Word',
  excel: 'Excel',
  ppt: 'PPT',
  txt: 'TXT',
  image: 'Image',
  other: 'File',
};

export function extensionOf(name = '') {
  return name.split('.').pop().toLowerCase();
}

export function typeOf(name) {
  return TYPE_BY_EXT[extensionOf(name)] || 'other';
}

export function isSupported(name) {
  return Boolean(TYPE_BY_EXT[extensionOf(name)]);
}

export function formatSize(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatDate(timestamp) {
  const locale = getLang();
  const date = new Date(timestamp);
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  if (sameDay) {
    const time = date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    return translate('date.today', { 0: time });
  }
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return translate('date.yesterday');
  try {
    return date.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
  } catch {
    return date.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  }
}

// Scan crop preference is stored as a language-neutral key: ask | auto | full.
// Older builds stored the English label, so migrate that on read.
const SCAN_CROP_KEY = 'docviewer-scan-crop';
const SCAN_CROP_VALUES = ['ask', 'auto', 'full'];
const SCAN_CROP_LEGACY = {
  'Ask every time': 'ask',
  'Auto crop edges': 'auto',
  'Keep full page': 'full',
};

export function getScanCrop() {
  try {
    const raw = localStorage.getItem(SCAN_CROP_KEY) || '';
    if (SCAN_CROP_VALUES.includes(raw)) return raw;
    if (SCAN_CROP_LEGACY[raw]) {
      localStorage.setItem(SCAN_CROP_KEY, SCAN_CROP_LEGACY[raw]);
      return SCAN_CROP_LEGACY[raw];
    }
  } catch {
    /* storage disabled */
  }
  return 'ask';
}

export function setScanCrop(value) {
  try {
    localStorage.setItem(SCAN_CROP_KEY, SCAN_CROP_VALUES.includes(value) ? value : 'ask');
  } catch {
    /* storage disabled */
  }
}

export async function makeFileRecord(file, extra = {}) {
  const name = extra.name || file.name || 'Untitled.pdf';
  return {
    id: crypto.randomUUID(),
    name,
    ext: extensionOf(name),
    type: extra.type || typeOf(name),
    size: file.size ?? 0,
    addedAt: Date.now(),
    updatedAt: Date.now(),
    lastOpenedAt: null,
    folderId: null,
    starred: false,
    blob: file,
    ...extra,
  };
}

export function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Could not read the file.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Save or share a generated file. On the web this triggers a normal browser download.
 * Inside the Android app it writes to the app cache and opens the Android share sheet
 * ("Save to Files", Drive, WhatsApp, …) because WebViews cannot stream blob downloads.
 */
export async function saveBlob(blob, name) {
  if (!Capacitor.isNativePlatform()) {
    downloadBlob(blob, name);
    return 'downloaded';
  }
  const { Filesystem, Directory } = await import('@capacitor/filesystem');
  const { Share } = await import('@capacitor/share');
  const safeName = (name || 'document').replace(/[\\/:*?"<>|]+/g, '-');
  const data = await blobToBase64(blob);
  const written = await Filesystem.writeFile({
    path: safeName,
    data,
    directory: Directory.Cache,
    recursive: true,
  });
  await Share.share({
    title: safeName,
    text: safeName,
    files: [written.uri],
    dialogTitle: translate('share.saveOrShare', { 0: safeName }),
  });
  return 'shared';
}

/**
 * Explicit Share action: opens the Android share sheet on native, the Web Share sheet
 * where file sharing is supported, and falls back to a normal download elsewhere.
 */
export async function shareFile(blob, name) {
  if (Capacitor.isNativePlatform()) return saveBlob(blob, name);
  const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
  if (typeof navigator !== 'undefined' && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      return 'shared';
    } catch (error) {
      if (error?.name === 'AbortError') return 'cancelled';
      throw error;
    }
  }
  return saveBlob(blob, name);
}

export async function shareText({ title, text, url }) {
  if (Capacitor.isNativePlatform()) {
    const { Share } = await import('@capacitor/share');
    await Share.share({ title, text: url ? `${text}\n${url}` : text, dialogTitle: title });
    return 'shared';
  }
  if (navigator.share) {
    await navigator.share({ title, text, url });
    return 'shared';
  }
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(url || text);
    return 'copied';
  }
  throw new Error('unsupported');
}
