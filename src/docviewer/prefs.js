const PREFS_KEY = 'docviewer-prefs';
const USAGE_KEY = 'docviewer-tool-usage';

export const DEFAULT_PREFS = {
  accent: 'orange',
  fontSize: 'default',
  haptics: true,
  thumbnails: true,
  readingProgress: true,
  pinchZoom: true,
  doubleTapZoom: true,
  rememberZoom: true,
  showZoomControls: true,
  syncCompareZoom: true,
  defaultZoom: 1,
  // Storage & Downloads preferences
  autoSaveDownloads: true,
  createSubfolder: true,
  preventOverwrite: true,
  saveBatchAsZip: false,
  openAfterConvert: true,
  addConvertedToRecent: true,
};

const DOC_ZOOM_KEY = 'docviewer-doc-zoom';

export function getDocZoom(docKey) {
  try {
    if (!docKey || !getPref('rememberZoom')) return Number(getPref('defaultZoom')) || 1;
    const map = JSON.parse(localStorage.getItem(DOC_ZOOM_KEY) || '{}');
    const val = Number(map?.[docKey]);
    return Number.isFinite(val) && val >= 0.5 && val <= 8 ? val : (Number(getPref('defaultZoom')) || 1);
  } catch {
    return 1;
  }
}

export function saveDocZoom(docKey, zoom) {
  try {
    if (!docKey || !getPref('rememberZoom')) return;
    const val = Math.max(0.5, Math.min(8, Number(zoom) || 1));
    const map = JSON.parse(localStorage.getItem(DOC_ZOOM_KEY) || '{}');
    map[docKey] = Math.round(val * 100) / 100;
    const keys = Object.keys(map);
    if (keys.length > 200) {
      for (const k of keys.slice(0, keys.length - 200)) delete map[k];
    }
    localStorage.setItem(DOC_ZOOM_KEY, JSON.stringify(map));
  } catch {
    /* Optional preference */
  }
}

export function resetZoomPrefs() {
  try {
    localStorage.removeItem(DOC_ZOOM_KEY);
  } catch {
    /* ignore */
  }
  return savePrefs({
    pinchZoom: true,
    doubleTapZoom: true,
    rememberZoom: true,
    showZoomControls: true,
    syncCompareZoom: true,
    defaultZoom: 1,
  });
}

export const ACCENTS = {
  orange: {
    label: 'Orange',
    swatch: '#FF6500',
    dark: { accent: '#FF6500', soft: 'rgba(255,101,0,.14)' },
    light: { accent: '#FF6500', soft: 'rgba(255,101,0,.10)' },
  },
  blue: {
    label: 'Blue',
    swatch: '#4F8DFF',
    dark: { accent: '#4F8DFF', soft: 'rgba(79,141,255,.15)' },
    light: { accent: '#2563EB', soft: 'rgba(37,99,235,.12)' },
  },
  violet: {
    label: 'Violet',
    swatch: '#9A7BFF',
    dark: { accent: '#9A7BFF', soft: 'rgba(154,123,255,.15)' },
    light: { accent: '#7C3AED', soft: 'rgba(124,58,237,.12)' },
  },
  green: {
    label: 'Green',
    swatch: '#2DD48A',
    dark: { accent: '#2DD48A', soft: 'rgba(45,212,138,.14)' },
    light: { accent: '#16A34A', soft: 'rgba(22,163,74,.12)' },
  },
  rose: {
    label: 'Rose',
    swatch: '#FF5C8A',
    dark: { accent: '#FF5C8A', soft: 'rgba(255,92,138,.14)' },
    light: { accent: '#E11D48', soft: 'rgba(225,29,72,.12)' },
  },
};

export const FONT_SIZES = {
  small: { label: 'Small', scale: 0.93 },
  default: { label: 'Default', scale: 1 },
  large: { label: 'Large', scale: 1.1 },
};

export function getPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    const merged = { ...DEFAULT_PREFS, ...(raw && typeof raw === 'object' ? raw : {}) };
    if (!ACCENTS[merged.accent]) merged.accent = 'orange';
    if (!FONT_SIZES[merged.fontSize]) merged.fontSize = 'default';
    merged.haptics = merged.haptics !== false;
    merged.thumbnails = merged.thumbnails !== false;
    merged.readingProgress = merged.readingProgress !== false;
    return merged;
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(next) {
  const merged = { ...getPrefs(), ...next };
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(merged));
  } catch {
    /* Preference simply won't persist. */
  }
  return merged;
}

export function getPref(key) {
  return getPrefs()[key] ?? DEFAULT_PREFS[key];
}

export function applyAppearance(prefs, resolvedTheme) {
  if (typeof document === 'undefined') return;
  const app = document.querySelector('.dv-app');
  if (!app) return;
  const accent = (ACCENTS[prefs.accent] || ACCENTS.orange)[resolvedTheme === 'light' ? 'light' : 'dark'];
  app.style.setProperty('--accent', accent.accent);
  app.style.setProperty('--accent-soft', accent.soft);
  app.style.setProperty('--grad', accent.accent);
  app.dataset.fontSize = prefs.fontSize || 'default';
  document.documentElement.style.setProperty('--dv-font-scale', String((FONT_SIZES[prefs.fontSize] || FONT_SIZES.default).scale));
}

export function haptic(ms = 8) {
  try {
    if (!getPref('haptics')) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    navigator.vibrate?.(ms);
  } catch {
    /* Haptics are optional. */
  }
}

export function getToolUsage() {
  try {
    const raw = JSON.parse(localStorage.getItem(USAGE_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

export function recordToolUsage(id) {
  const usage = getToolUsage();
  const entry = usage[id] && typeof usage[id] === 'object' ? usage[id] : { count: 0, last: 0 };
  usage[id] = { count: (Number(entry.count) || 0) + 1, last: Date.now() };
  try {
    localStorage.setItem(USAGE_KEY, JSON.stringify(usage));
  } catch {
    /* Usage tracking is optional. */
  }
  return usage;
}
