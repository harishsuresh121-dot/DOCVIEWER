// Persistent local IndexedDB storage for user-imported licensed fonts.
// Zero external servers, zero cloud uploads — survives browser refresh,
// app restart, offline use, and service-worker updates.

const DB_NAME = 'docviewer-fonts';
const DB_VERSION = 1;
const STORE_NAME = 'fonts';

function hasIdb() {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openFontDb() {
  return new Promise((resolve, reject) => {
    if (!hasIdb()) return resolve(null);
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Could not open local font database.'));
  });
}

export async function savePersistedFont(entry) {
  const db = await openFontDb();
  if (!db) return false;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(entry);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error || new Error('Could not save font locally.'));
  });
}

export async function loadPersistedFonts() {
  const db = await openFontDb();
  if (!db) return [];
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
    req.onerror = () => reject(req.error || new Error('Could not read saved fonts.'));
  });
}

export async function deletePersistedFont(id) {
  const db = await openFontDb();
  if (!db) return false;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error || new Error('Could not remove saved font.'));
  });
}

export async function clearPersistedFonts() {
  const db = await openFontDb();
  if (!db) return false;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error || new Error('Could not clear saved fonts.'));
  });
}
