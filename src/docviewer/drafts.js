// Lightweight, versioned local draft persistence (100% on-device, no network).
// Uses an injectable Storage-like backend so it can be tested in Node.

const PREFIX = 'docviewer:drafts:v1:';
const ENVELOPE_VERSION = 1;
export const DRAFT_KEYS = {
  createPdf: 'create-pdf',
  createTxt: 'create-txt',
  batchSettings: 'batch-settings',
  annotations: (mode, file) => `pdf-editor:${mode}:${file?.name || 'unknown'}:${file?.size || 0}`,
};

function defaultStorage() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) return globalThis.localStorage;
  } catch { /* storage disabled */ }
  return null;
}

export function createDraftStore(storage = null) {
  const store = storage || defaultStorage();
  const ok = () => Boolean(store && typeof store.getItem === 'function' && typeof store.setItem === 'function');
  return {
    save(key, data, now = Date.now()) {
      if (!ok()) return false;
      try {
        store.setItem(PREFIX + key, JSON.stringify({ v: ENVELOPE_VERSION, savedAt: now, data }));
        return true;
      } catch {
        return false;
      }
    },
    load(key) {
      if (!ok()) return null;
      try {
        const raw = store.getItem(PREFIX + key);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || parsed.v !== ENVELOPE_VERSION) return null;
        return parsed;
      } catch {
        return null;
      }
    },
    remove(key) {
      if (!ok()) return false;
      try { store.removeItem(PREFIX + key); return true; } catch { return false; }
    },
    list(now = Date.now()) {
      if (!ok() || typeof store.key !== 'function' || typeof store.length !== 'number') return [];
      const out = [];
      for (let i = 0; i < store.length; i += 1) {
        const rawKey = store.key(i);
        if (!rawKey || !rawKey.startsWith(PREFIX)) continue;
        const entry = this.load(rawKey.slice(PREFIX.length));
        if (entry) out.push({ key: rawKey.slice(PREFIX.length), ...entry });
      }
      return out.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    },
    prune({ maxAgeMs = 7 * 24 * 60 * 60 * 1000, maxEntries = 20, now = Date.now() } = {}) {
      if (!ok() || typeof store.key !== 'function' || typeof store.length !== 'number') return { removed: 0 };
      const entries = this.list(now);
      let removed = 0;
      entries.forEach((entry, index) => {
        const stale = now - (entry.savedAt || 0) > maxAgeMs;
        const over = index >= maxEntries;
        if (stale || over) {
          if (this.remove(entry.key)) removed += 1;
        }
      });
      return { removed, kept: entries.length - removed };
    },
    clearAll() {
      if (!ok() || typeof store.key !== 'function' || typeof store.length !== 'number') return 0;
      let removed = 0;
      const keys = [];
      for (let i = 0; i < store.length; i += 1) {
        const rawKey = store.key(i);
        if (rawKey && rawKey.startsWith(PREFIX)) keys.push(rawKey);
      }
      for (const rawKey of keys) {
        try { store.removeItem(rawKey); removed += 1; } catch { /* noop */ }
      }
      return removed;
    },
  };
}

export function debounce(fn, wait = 400) {
  let timer = null;
  const wrapped = (...args) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; fn(...args); }, wait);
  };
  wrapped.flush = (...args) => {
    if (timer) { clearTimeout(timer); timer = null; }
    fn(...args);
  };
  wrapped.cancel = () => {
    if (timer) { clearTimeout(timer); timer = null; }
  };
  return wrapped;
}

export const drafts = createDraftStore();
