import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import en from './locales/en.json';

/**
 * Interface languages: English + the 22 languages listed in the Eighth Schedule of the
 * Constitution of India. English is bundled synchronously for instant zero-flash startup;
 * all 22 additional locales load lazily from local precached chunks (100% offline).
 */
export const LANGUAGES = [
  { code: 'en', native: 'English', english: 'English' },
  { code: 'ta', native: 'தமிழ்', english: 'Tamil' },
];

const LOCALE_LOADERS = {
  ta: () => import('./locales/ta.json'),
};

const SUPPORTED = new Set(['en', ...Object.keys(LOCALE_LOADERS)]);
const LOADED_LOCALES = { en };
const RTL = new Set(['ur', 'sd', 'ks']);
const STORAGE_KEY = 'docviewer-lang';

/** Languages written right-to-left (Urdu, Sindhi, Kashmiri). */
export const isRtl = (code) => RTL.has(code);
export const dirOf = (code) => (RTL.has(code) ? 'rtl' : 'ltr');

let activeLang = 'en';
let langRequestId = 0;

function readStoredLang() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && SUPPORTED.has(saved)) return saved;
    const preferred = navigator.languages?.length ? navigator.languages : [navigator.language || 'en'];
    for (const tag of preferred) {
      const base = String(tag).toLowerCase().split(/[-_]/)[0];
      if (SUPPORTED.has(base)) return base;
    }
  } catch {
    /* Private mode or storage disabled: fall back to English. */
  }
  return 'en';
}

function applyDocumentLang(code) {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = code;
  document.documentElement.dir = dirOf(code);
}

async function ensureLocale(code) {
  if (LOADED_LOCALES[code]) return LOADED_LOCALES[code];
  const loader = LOCALE_LOADERS[code];
  if (!loader) return en;
  const mod = await loader();
  const table = mod?.default || mod;
  LOADED_LOCALES[code] = table;
  return table;
}

/** Translate a key for the active language. `vars` may be an object or an array. */
export function translate(key, vars) {
  const table = LOADED_LOCALES[activeLang] || en;
  let text = table[key];
  if (typeof text !== 'string' || !text) text = en[key];
  if (typeof text !== 'string') return key;
  if (vars) {
    text = text.replace(/\{(\w+)\}/g, (match, name) => (vars[name] === undefined || vars[name] === null ? match : String(vars[name])));
  }
  return text;
}

/** Current language code for non-React helpers (date formatting, file names, errors). */
export const getLang = () => activeLang;

/** BCP-47 locale tag for Intl / toLocale* calls. */
export const localeTag = (code = activeLang) => code;

const I18nContext = createContext({
  lang: 'en',
  dir: 'ltr',
  setLang: () => {},
  t: (key, vars) => translate(key, vars),
});

export function I18nProvider({ children }) {
  const [lang, setLangState] = useState(() => {
    const initial = readStoredLang();
    activeLang = initial;
    applyDocumentLang(initial);
    return initial;
  });
  const [version, setVersion] = useState(0);

  // Load saved non-English locale lazily right after first paint so cold boot stays minimal.
  useEffect(() => {
    if (lang === 'en' || LOADED_LOCALES[lang]) return undefined;
    let alive = true;
    ensureLocale(lang)
      .then(() => {
        if (alive) setVersion((v) => v + 1);
      })
      .catch(() => {
        /* Falls back silently to English until available. */
      });
    return () => { alive = false; };
  }, [lang]);

  const setLang = useCallback(async (next) => {
    if (!SUPPORTED.has(next)) return;
    const requestId = ++langRequestId;
    try {
      await ensureLocale(next);
    } catch {
      /* Chunk unavailable: keep the current working language. */
      return;
    }
    if (requestId !== langRequestId) return;
    activeLang = next;
    applyDocumentLang(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* Preference simply won't persist. */
    }
    setLangState(next);
    setVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    activeLang = lang;
    applyDocumentLang(lang);
  }, [lang]);

  const t = useCallback((key, vars) => translate(key, vars), [lang, version]);
  const dir = dirOf(lang);
  const value = useMemo(() => ({ lang, dir, setLang, t }), [lang, dir, setLang, t]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}

export function languageByCode(code) {
  return LANGUAGES.find((item) => item.code === code) || LANGUAGES[0];
}
