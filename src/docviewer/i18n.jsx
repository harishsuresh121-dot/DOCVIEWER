import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import en from './locales/en.json';
import hi from './locales/hi.json';
import ta from './locales/ta.json';
import te from './locales/te.json';
import kn from './locales/kn.json';
import ml from './locales/ml.json';
import bn from './locales/bn.json';
import mr from './locales/mr.json';
import gu from './locales/gu.json';
import pa from './locales/pa.json';
import or from './locales/or.json';
import as from './locales/as.json';
import ur from './locales/ur.json';
import sd from './locales/sd.json';
import ks from './locales/ks.json';
import sa from './locales/sa.json';
import mai from './locales/mai.json';
import doi from './locales/doi.json';
import kok from './locales/kok.json';
import ne from './locales/ne.json';
import brx from './locales/brx.json';
import mni from './locales/mni.json';
import sat from './locales/sat.json';

/**
 * Interface languages: English + the 22 languages listed in the Eighth Schedule of the
 * Constitution of India. `native` is what the picker shows to speakers of that language.
 */
export const LANGUAGES = [
  { code: 'en', native: 'English', english: 'English' },
  { code: 'hi', native: 'हिन्दी', english: 'Hindi' },
  { code: 'bn', native: 'বাংলা', english: 'Bengali' },
  { code: 'mr', native: 'मराठी', english: 'Marathi' },
  { code: 'te', native: 'తెలుగు', english: 'Telugu' },
  { code: 'ta', native: 'தமிழ்', english: 'Tamil' },
  { code: 'gu', native: 'ગુજરાતી', english: 'Gujarati' },
  { code: 'ur', native: 'اردو', english: 'Urdu' },
  { code: 'kn', native: 'ಕನ್ನಡ', english: 'Kannada' },
  { code: 'or', native: 'ଓଡ଼ିଆ', english: 'Odia' },
  { code: 'ml', native: 'മലയാളം', english: 'Malayalam' },
  { code: 'pa', native: 'ਪੰਜਾਬੀ', english: 'Punjabi' },
  { code: 'as', native: 'অসমীয়া', english: 'Assamese' },
  { code: 'mai', native: 'मैथिली', english: 'Maithili' },
  { code: 'sat', native: 'ᱥᱟᱱᱛᱟᱲᱤ', english: 'Santali' },
  { code: 'ks', native: 'کٲشُر', english: 'Kashmiri' },
  { code: 'ne', native: 'नेपाली', english: 'Nepali' },
  { code: 'sd', native: 'سنڌي', english: 'Sindhi' },
  { code: 'kok', native: 'कोंकणी', english: 'Konkani' },
  { code: 'doi', native: 'डोगरी', english: 'Dogri' },
  { code: 'mni', native: 'ꯃꯤꯇꯩꯂꯣꯟ' , english: 'Manipuri' },
  { code: 'brx', native: 'बड़ो', english: 'Bodo' },
  { code: 'sa', native: 'संस्कृतम्', english: 'Sanskrit' },
];

const LOCALES = { en, hi, bn, mr, te, ta, gu, ur, kn, or, ml, pa, as, mai, sat, ks, ne, sd, kok, doi, mni, brx, sa };
const RTL = new Set(['ur', 'sd', 'ks']);
const STORAGE_KEY = 'docviewer-lang';

/** Languages written right-to-left (Urdu, Sindhi, Kashmiri). */
export const isRtl = (code) => RTL.has(code);
export const dirOf = (code) => (RTL.has(code) ? 'rtl' : 'ltr');

let activeLang = 'en';

function readStoredLang() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && LOCALES[saved]) return saved;
    const preferred = navigator.languages?.length ? navigator.languages : [navigator.language || 'en'];
    for (const tag of preferred) {
      const base = String(tag).toLowerCase().split(/[-_]/)[0];
      if (LOCALES[base]) return base;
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

/** Translate a key for the active language. `vars` may be an object or an array. */
export function translate(key, vars) {
  const table = LOCALES[activeLang] || en;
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

  const setLang = useCallback((next) => {
    if (!LOCALES[next]) return;
    activeLang = next;
    applyDocumentLang(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* Preference simply won't persist. */
    }
    setLangState(next);
  }, []);

  useEffect(() => {
    activeLang = lang;
    applyDocumentLang(lang);
  }, [lang]);

  const t = useCallback((key, vars) => translate(key, vars), [lang]);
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
