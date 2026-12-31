import { Capacitor } from '@capacitor/core';
import { getLang, translate } from './i18n';

const DB_NAME = 'docviewer-db';
const DB_VERSION = 4;
export const FILE_INDEXES = ['updatedAt', 'lastOpenedAt', 'type', 'starred', 'addedAt', 'name', 'size'];
export const FILE_SORT_FIELDS = ['updatedAt', 'addedAt', 'lastOpenedAt', 'name', 'size'];
let connection;

function openDb() {
  if (connection) return connection;
  connection = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      const tx = request.transaction;
      let filesStore;
      if (!db.objectStoreNames.contains('files')) {
        filesStore = db.createObjectStore('files', { keyPath: 'id' });
      } else {
        filesStore = tx.objectStore('files');
      }
      for (const idx of FILE_INDEXES) {
        if (!filesStore.indexNames.contains(idx)) {
          filesStore.createIndex(idx, idx, { unique: false });
        }
      }
      if (!db.objectStoreNames.contains('trash')) db.createObjectStore('trash', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('folders')) db.createObjectStore('folders', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('drafts')) db.createObjectStore('drafts', { keyPath: 'key' });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        try { db.close(); } catch { /* noop */ }
        connection = null;
      };
      db.onclose = () => { connection = null; };
      resolve(db);
    };
    request.onerror = () => {
      connection = null;
      reject(request.error);
    };
  });
  return connection;
}

export async function getStorageEstimate() {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null;
  try {
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    return { usage, quota, percent: quota > 0 ? Math.min(100, (usage / quota) * 100) : 0 };
  } catch {
    return null;
  }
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

// --- IndexedDB pagination, filtered query, and count helpers (files store) ---
export function matchesFileFilter(file, filter = {}) {
  if (!file) return false;
  if (filter.type && file.type !== filter.type) return false;
  if (filter.starred != null && Boolean(file.starred) !== Boolean(filter.starred)) return false;
  if (filter.folderId !== undefined && (file.folderId || null) !== (filter.folderId || null)) return false;
  if (filter.hiddenFromRecent === false && file.hiddenFromRecent) return false;
  if (filter.query) {
    const q = String(filter.query).toLowerCase();
    if (!String(file.name || '').toLowerCase().includes(q)) return false;
  }
  return true;
}

function normalizePageOptions(options = {}) {
  const sort = FILE_SORT_FIELDS.includes(options.sort) ? options.sort : 'updatedAt';
  return {
    filter: options.filter || {},
    sort,
    direction: options.direction === 'asc' ? 'next' : 'prev',
    limit: Math.max(1, Math.min(1000, Number(options.limit) || 50)),
    offset: Math.max(0, Number(options.offset) || 0),
    cursor: options.cursor || null,
  };
}

/**
 * Offset-based indexed pagination (sorted by an indexed field) with optional filters.
 */
export async function queryFilesPage(options = {}) {
  const { filter, sort, direction, limit, offset } = normalizePageOptions(options);
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', 'readonly');
    const index = tx.objectStore('files').index(sort);
    const items = [];
    let skipped = 0;
    let hasMore = false;
    let totalScanned = 0;
    const request = index.openCursor(null, direction);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return resolve({ items, hasMore: false, scanned: totalScanned });
      totalScanned += 1;
      const value = cursor.value;
      if (matchesFileFilter(value, filter)) {
        if (skipped < offset) {
          skipped += 1;
        } else if (items.length < limit) {
          items.push(value);
        } else {
          hasMore = true;
          return resolve({ items, hasMore: true, scanned: totalScanned });
        }
      }
      cursor.continue();
    };
  });
}

/**
 * Keyset pagination: pass the returned nextCursor back to fetch the next page without
 * rescanning earlier records. Cursor = { value, id } of the last returned record.
 */
export async function pageFiles(options = {}) {
  const { filter, sort, direction, limit, cursor } = normalizePageOptions(options);
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', 'readonly');
    const index = tx.objectStore('files').index(sort);
    let range = null;
    if (cursor && cursor.value != null) {
      range = direction === 'next'
        ? IDBKeyRange.lowerBound(cursor.value, false)
        : IDBKeyRange.upperBound(cursor.value, false);
    }
    const items = [];
    let lastValue = null;
    let lastId = null;
    let hasMore = false;
    let scanned = 0;
    const request = index.openCursor(range, direction);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const cursorObj = request.result;
      if (!cursorObj) {
        return resolve({ items, hasMore: false, nextCursor: null, scanned });
      }
      scanned += 1;
      const value = cursorObj.value;
      const key = cursorObj.key;
      const primaryKey = cursorObj.primaryKey;
      let skip = false;
      if (cursor && cursor.value != null && key === cursor.value && cursor.id != null) {
        // Tie-break records sharing the same sort value by primary key ordering.
        if (direction === 'next') skip = String(primaryKey) <= String(cursor.id);
        else skip = String(primaryKey) >= String(cursor.id);
      }
      if (!skip && matchesFileFilter(value, filter)) {
        if (items.length < limit) {
          items.push(value);
          lastValue = key;
          lastId = primaryKey;
        } else {
          hasMore = true;
          return resolve({
            items,
            hasMore: true,
            nextCursor: items.length ? { value: lastValue, id: lastId } : null,
            scanned,
          });
        }
      }
      cursorObj.continue();
    };
  });
}

export async function countFiles(filter = {}) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', 'readonly');
    const store = tx.objectStore('files');
    const request = store.openCursor();
    let count = 0;
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return resolve(count);
      if (matchesFileFilter(cursor.value, filter)) count += 1;
      cursor.continue();
    };
  });
}

// --- Durable draft / recovery records (drafts store) ---
export async function saveDraftRecord(key, data) {
  return put('drafts', { key, data, updatedAt: Date.now() });
}
export async function loadDraftRecord(key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction('drafts').objectStore('drafts').get(key);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  });
}
export const deleteDraftRecord = (key) => remove('drafts', key);
export const clearDraftRecords = () => clear('drafts');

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
  zip: 'zip',
};

export const TYPE_LABEL = {
  pdf: 'PDF',
  word: 'Word',
  excel: 'Excel',
  ppt: 'PPT',
  txt: 'TXT',
  image: 'Image',
  zip: 'ZIP',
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
