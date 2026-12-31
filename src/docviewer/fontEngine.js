// Local, offline Font Preservation, Detection, Compatibility & Permission Engine for DOCVIEWER.
// Inspects DOCX/PPTX/XLSX archives and PDFs to detect declared font families,
// theme fonts, style inheritance, affected pages, embedded fonts, OpenType fsType
// embedding permissions, complex scripts (Tamil, Hindi, Arabic, etc.), and local
// availability — with ZERO external network calls.

import JSZip from 'jszip';
import {
  savePersistedFont,
  loadPersistedFonts,
  deletePersistedFont,
} from './fontStorage.js';

export const CONVERSION_ENGINE_VERSION = '2.2.0-exact-subset-metrics';

export const KNOWN_FONTS = [
  'Arial',
  'Times New Roman',
  'Calibri',
  'Cambria',
  'Aptos',
  'Aptos Display',
  'Helvetica',
  'Georgia',
  'Verdana',
  'Tahoma',
  'Courier New',
  'Garamond',
  'Century Gothic',
  'Book Antiqua',
  'Comic Sans MS',
  'Trebuchet MS',
  'Segoe UI',
  'Inter',
  'Roboto',
  'Poppins',
  'Open Sans',
  'Montserrat',
  'Liberation Sans',
  'Liberation Serif',
  'Liberation Mono',
  'Carlito',
  'Caladea',
  'Noto Sans',
  'Noto Serif',
  'Noto Sans Tamil',
  'Noto Serif Tamil',
  'Noto Sans Devanagari',
  'Noto Sans Malayalam',
  'Noto Sans Telugu',
  'Noto Sans Kannada',
  'Latha',
  'Vijaya',
  'Nirmala UI',
];

// Metric-compatible local fallback chains. Never substitutes with the app UI font (Manrope).
const FALLBACK_CHAINS = {
  arial: ['Arial', 'Liberation Sans', 'Noto Sans'],
  helvetica: ['Helvetica', 'Liberation Sans', 'Noto Sans'],
  'times new roman': ['Times New Roman', 'Liberation Serif', 'Caladea', 'Noto Sans'],
  times: ['Times New Roman', 'Liberation Serif', 'Caladea', 'Noto Sans'],
  calibri: ['Calibri', 'Carlito', 'Liberation Sans', 'Noto Sans'],
  aptos: ['Aptos', 'Carlito', 'Noto Sans', 'Liberation Sans'],
  'aptos display': ['Aptos Display', 'Aptos', 'Carlito', 'Noto Sans', 'Liberation Sans'],
  'century gothic': ['Century Gothic', 'Liberation Sans', 'Noto Sans'],
  'book antiqua': ['Book Antiqua', 'Caladea', 'Liberation Serif', 'Noto Sans'],
  'comic sans ms': ['Comic Sans MS', 'Liberation Sans', 'Noto Sans'],
  cambria: ['Cambria', 'Caladea', 'Liberation Serif', 'Noto Sans'],
  georgia: ['Georgia', 'Caladea', 'Liberation Serif', 'Noto Sans'],
  garamond: ['Garamond', 'Caladea', 'Liberation Serif', 'Noto Sans'],
  palatino: ['Palatino', 'Caladea', 'Liberation Serif', 'Noto Sans'],
  verdana: ['Verdana', 'Liberation Sans', 'Noto Sans'],
  tahoma: ['Tahoma', 'Liberation Sans', 'Noto Sans'],
  'trebuchet ms': ['Trebuchet MS', 'Liberation Sans', 'Noto Sans'],
  'segoe ui': ['Segoe UI', 'Carlito', 'Noto Sans', 'Liberation Sans'],
  'courier new': ['Courier New', 'Liberation Mono'],
  courier: ['Courier', 'Liberation Mono'],
  consolas: ['Consolas', 'Liberation Mono'],
  inter: ['Inter', 'Noto Sans', 'Liberation Sans'],
  roboto: ['Roboto', 'Noto Sans', 'Liberation Sans'],
  poppins: ['Poppins', 'Noto Sans', 'Liberation Sans'],
  'open sans': ['Open Sans', 'Noto Sans', 'Liberation Sans'],
  montserrat: ['Montserrat', 'Noto Sans', 'Liberation Sans'],
  'noto sans': ['Noto Sans', 'Liberation Sans'],
  'noto serif': ['Noto Serif', 'Caladea', 'Liberation Serif'],
  'noto sans tamil': ['Noto Sans Tamil'],
  'noto serif tamil': ['Noto Serif Tamil', 'Noto Sans Tamil'],
  latha: ['Latha', 'Noto Sans Tamil'],
  vijaya: ['Vijaya', 'Noto Sans Tamil'],
  'nirmala ui': ['Nirmala UI', 'Noto Sans Tamil', 'Noto Sans'],
  'liberation sans': ['Liberation Sans'],
  'liberation serif': ['Liberation Serif'],
  'liberation mono': ['Liberation Mono'],
  carlito: ['Carlito'],
  caladea: ['Caladea'],
};

const SCRIPT_PATTERNS = [
  { id: 'tamil', label: 'Tamil', regex: /[\u0B80-\u0BFF]/, fallback: ['Noto Sans Tamil'] },
  { id: 'devanagari', label: 'Hindi / Devanagari', regex: /[\u0900-\u097F]/, fallback: ['Noto Sans Devanagari', 'Nirmala UI'] },
  { id: 'malayalam', label: 'Malayalam', regex: /[\u0D00-\u0D7F]/, fallback: ['Noto Sans Malayalam', 'Nirmala UI'] },
  { id: 'telugu', label: 'Telugu', regex: /[\u0C00-\u0C7F]/, fallback: ['Noto Sans Telugu', 'Nirmala UI'] },
  { id: 'kannada', label: 'Kannada', regex: /[\u0C80-\u0CFF]/, fallback: ['Noto Sans Kannada', 'Nirmala UI'] },
  { id: 'bengali', label: 'Bengali', regex: /[\u0980-\u09FF]/, fallback: ['Noto Sans Bengali', 'Nirmala UI'] },
  { id: 'arabic', label: 'Arabic', regex: /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/, fallback: ['Noto Sans Arabic', 'Tahoma', 'Arial'] },
];

// Bundled offline static TTF catalog (all SIL OFL / Apache 2.0).
export const BUNDLED_FONT_FILES = {
  'liberation sans': {
    family: 'Liberation Sans',
    pdfName: 'LiberationSans',
    license: 'SIL OFL',
    equivalentFor: 'Arial / Helvetica',
    files: {
      normal: 'LiberationSans-Regular.ttf',
      bold: 'LiberationSans-Bold.ttf',
      italic: 'LiberationSans-Italic.ttf',
      bolditalic: 'LiberationSans-BoldItalic.ttf',
    },
  },
  'liberation serif': {
    family: 'Liberation Serif',
    pdfName: 'LiberationSerif',
    license: 'SIL OFL',
    equivalentFor: 'Times New Roman',
    files: {
      normal: 'LiberationSerif-Regular.ttf',
      bold: 'LiberationSerif-Bold.ttf',
      italic: 'LiberationSerif-Italic.ttf',
      bolditalic: 'LiberationSerif-BoldItalic.ttf',
    },
  },
  'liberation mono': {
    family: 'Liberation Mono',
    pdfName: 'LiberationMono',
    license: 'SIL OFL',
    equivalentFor: 'Courier New',
    files: {
      normal: 'LiberationMono-Regular.ttf',
      bold: 'LiberationMono-Bold.ttf',
      italic: 'LiberationMono-Italic.ttf',
      bolditalic: 'LiberationMono-BoldItalic.ttf',
    },
  },
  carlito: {
    family: 'Carlito',
    pdfName: 'Carlito',
    license: 'SIL OFL',
    equivalentFor: 'Calibri / Aptos',
    files: {
      normal: 'Carlito-Regular.ttf',
      bold: 'Carlito-Bold.ttf',
      italic: 'Carlito-Italic.ttf',
      bolditalic: 'Carlito-BoldItalic.ttf',
    },
  },
  caladea: {
    family: 'Caladea',
    pdfName: 'Caladea',
    license: 'Apache 2.0 / OFL',
    equivalentFor: 'Cambria / Georgia',
    files: {
      normal: 'Caladea-Regular.ttf',
      bold: 'Caladea-Bold.ttf',
      italic: 'Caladea-Italic.ttf',
      bolditalic: 'Caladea-BoldItalic.ttf',
    },
  },
  'noto sans': {
    family: 'Noto Sans',
    pdfName: 'NotoSans',
    license: 'SIL OFL',
    equivalentFor: 'General Unicode & Currency (₹ € £ ± × ÷)',
    files: {
      normal: 'NotoSans-Regular.ttf',
      bold: 'NotoSans-Bold.ttf',
      italic: 'NotoSans-Italic.ttf',
      bolditalic: 'NotoSans-BoldItalic.ttf',
    },
  },
  'noto sans tamil': {
    family: 'Noto Sans Tamil',
    pdfName: 'NotoSansTamil',
    license: 'SIL OFL',
    equivalentFor: 'Tamil Unicode',
    files: {
      normal: 'NotoSansTamil-Regular.ttf',
      bold: 'NotoSansTamil-Bold.ttf',
      italic: 'NotoSansTamil-Regular.ttf',
      bolditalic: 'NotoSansTamil-Bold.ttf',
    },
  },
  'noto serif tamil': {
    family: 'Noto Serif Tamil',
    pdfName: 'NotoSerifTamil',
    license: 'SIL OFL',
    equivalentFor: 'Tamil Serif Unicode',
    files: {
      normal: 'NotoSerifTamil-Regular.ttf',
      bold: 'NotoSerifTamil-Bold.ttf',
      italic: 'NotoSerifTamil-Regular.ttf',
      bolditalic: 'NotoSerifTamil-Bold.ttf',
    },
  },
  'noto sans devanagari': {
    family: 'Noto Sans Devanagari',
    pdfName: 'NotoSansDevanagari',
    license: 'SIL OFL',
    equivalentFor: 'Hindi / Devanagari Unicode',
    files: {
      normal: 'NotoSansDevanagari-Regular.ttf',
      bold: 'NotoSansDevanagari-Bold.ttf',
      italic: 'NotoSansDevanagari-Regular.ttf',
      bolditalic: 'NotoSansDevanagari-Bold.ttf',
    },
  },
  'noto sans malayalam': {
    family: 'Noto Sans Malayalam',
    pdfName: 'NotoSansMalayalam',
    license: 'SIL OFL',
    equivalentFor: 'Malayalam Unicode',
    files: {
      normal: 'NotoSansMalayalam-Regular.ttf',
      bold: 'NotoSansMalayalam-Bold.ttf',
      italic: 'NotoSansMalayalam-Regular.ttf',
      bolditalic: 'NotoSansMalayalam-Bold.ttf',
    },
  },
  'noto sans telugu': {
    family: 'Noto Sans Telugu',
    pdfName: 'NotoSansTelugu',
    license: 'SIL OFL',
    equivalentFor: 'Telugu Unicode',
    files: {
      normal: 'NotoSansTelugu-Regular.ttf',
      bold: 'NotoSansTelugu-Bold.ttf',
      italic: 'NotoSansTelugu-Regular.ttf',
      bolditalic: 'NotoSansTelugu-Bold.ttf',
    },
  },
  'noto sans kannada': {
    family: 'Noto Sans Kannada',
    pdfName: 'NotoSansKannada',
    license: 'SIL OFL',
    equivalentFor: 'Kannada Unicode',
    files: {
      normal: 'NotoSansKannada-Regular.ttf',
      bold: 'NotoSansKannada-Bold.ttf',
      italic: 'NotoSansKannada-Regular.ttf',
      bolditalic: 'NotoSansKannada-Bold.ttf',
    },
  },
  'noto serif': {
    family: 'Noto Serif',
    pdfName: 'NotoSerif',
    license: 'SIL OFL',
    equivalentFor: 'Unicode Serif',
    files: {
      normal: 'NotoSerif-Regular.ttf',
      bold: 'NotoSerif-Bold.ttf',
      italic: 'NotoSerif-Regular.ttf',
      bolditalic: 'NotoSerif-Bold.ttf',
    },
  },
};

export const BUNDLED_FONT_CATALOG = [
  { family: 'Liberation Serif', license: 'SIL OFL', equivalentFor: 'Times New Roman', variants: 'Regular, Bold, Italic, Bold Italic', files: ['LiberationSerif-Regular.ttf', 'LiberationSerif-Bold.ttf', 'LiberationSerif-Italic.ttf', 'LiberationSerif-BoldItalic.ttf'] },
  { family: 'Carlito', license: 'SIL OFL', equivalentFor: 'Calibri / Aptos', variants: 'Regular, Bold, Italic, Bold Italic', files: ['Carlito-Regular.ttf', 'Carlito-Bold.ttf', 'Carlito-Italic.ttf', 'Carlito-BoldItalic.ttf'] },
  { family: 'Caladea', license: 'Apache 2.0 / OFL', equivalentFor: 'Cambria / Georgia', variants: 'Regular, Bold, Italic, Bold Italic', files: ['Caladea-Regular.ttf', 'Caladea-Bold.ttf', 'Caladea-Italic.ttf', 'Caladea-BoldItalic.ttf'] },
  { family: 'Liberation Sans', license: 'SIL OFL', equivalentFor: 'Arial / Helvetica', variants: 'Regular, Bold, Italic, Bold Italic', files: ['LiberationSans-Regular.ttf', 'LiberationSans-Bold.ttf', 'LiberationSans-Italic.ttf', 'LiberationSans-BoldItalic.ttf'] },
  { family: 'Liberation Mono', license: 'SIL OFL', equivalentFor: 'Courier New', variants: 'Regular, Bold, Italic, Bold Italic', files: ['LiberationMono-Regular.ttf', 'LiberationMono-Bold.ttf', 'LiberationMono-Italic.ttf', 'LiberationMono-BoldItalic.ttf'] },
  { family: 'Noto Sans', license: 'SIL OFL', equivalentFor: 'Unicode Latin & Currency (₹)', variants: 'Regular, Bold, Italic, Bold Italic', files: ['NotoSans-Regular.ttf', 'NotoSans-Bold.ttf', 'NotoSans-Italic.ttf', 'NotoSans-BoldItalic.ttf'] },
  { family: 'Noto Sans Tamil', license: 'SIL OFL', equivalentFor: 'Tamil Unicode', variants: 'Regular, Bold', files: ['NotoSansTamil-Regular.ttf', 'NotoSansTamil-Bold.ttf'] },
  { family: 'Noto Serif Tamil', license: 'SIL OFL', equivalentFor: 'Tamil Serif Unicode', variants: 'Regular, Bold', files: ['NotoSerifTamil-Regular.ttf', 'NotoSerifTamil-Bold.ttf'] },
  { family: 'Noto Sans Devanagari', license: 'SIL OFL', equivalentFor: 'Hindi / Devanagari', variants: 'Regular, Bold', files: ['NotoSansDevanagari-Regular.ttf', 'NotoSansDevanagari-Bold.ttf'] },
  { family: 'Noto Sans Malayalam', license: 'SIL OFL', equivalentFor: 'Malayalam Unicode', variants: 'Regular, Bold', files: ['NotoSansMalayalam-Regular.ttf', 'NotoSansMalayalam-Bold.ttf'] },
  { family: 'Noto Sans Telugu', license: 'SIL OFL', equivalentFor: 'Telugu Unicode', variants: 'Regular, Bold', files: ['NotoSansTelugu-Regular.ttf', 'NotoSansTelugu-Bold.ttf'] },
  { family: 'Noto Sans Kannada', license: 'SIL OFL', equivalentFor: 'Kannada Unicode', variants: 'Regular, Bold', files: ['NotoSansKannada-Regular.ttf', 'NotoSansKannada-Bold.ttf'] },
  { family: 'Noto Serif', license: 'SIL OFL', equivalentFor: 'Unicode Serif', variants: 'Regular, Bold', files: ['NotoSerif-Regular.ttf', 'NotoSerif-Bold.ttf'] },
  { family: 'Manrope', license: 'SIL OFL', equivalentFor: 'App UI only (never used for documents)', variants: 'Variable', files: ['manrope-latin.woff2', 'manrope-latin-ext.woff2'] },
];

const BUNDLED_OFFLINE_FONTS = new Set([...Object.keys(BUNDLED_FONT_FILES), 'manrope']);

const SUBSTITUTION_NOTES = {
  arial: 'Original font unavailable. Liberation Sans is available as a compatible replacement. Import the original font or switch to Compatible Mode to continue.',
  helvetica: 'Original font unavailable. Liberation Sans is available as a compatible replacement. Import the original font or switch to Compatible Mode to continue.',
  'times new roman': 'Original font unavailable. Liberation Serif is available as a compatible replacement. Import the original font or switch to Compatible Mode to continue.',
  times: 'Original font unavailable. Liberation Serif is available as a compatible replacement. Import the original font or switch to Compatible Mode to continue.',
  calibri: 'Original font unavailable. Carlito is available as a compatible replacement. Import the original font or switch to Compatible Mode to continue.',
  cambria: 'Original font unavailable. Caladea is available as a compatible replacement. Import the original font or switch to Compatible Mode to continue.',
  aptos: 'Original font unavailable. Carlito is available as a compatible replacement. Import the original font or switch to Compatible Mode to continue.',
  'courier new': 'Original font unavailable. Liberation Mono is available as a compatible replacement. Import the original font or switch to Compatible Mode to continue.',
  georgia: 'Original font unavailable. Caladea is available as a compatible replacement. Import the original font or switch to Compatible Mode to continue.',
  latha: 'Original font unavailable. Noto Sans Tamil is available as a compatible replacement. Import the original font or switch to Compatible Mode to continue.',
  vijaya: 'Original font unavailable. Noto Sans Tamil is available as a compatible replacement. Import the original font or switch to Compatible Mode to continue.',
};

// User-imported font binaries (key = normalized lowercase family, value = { name, variants: { style -> { bytes, fsType, restricted, format, fileName } } }).
const userFonts = new Map();

export function normalizeFontName(raw = '') {
  return String(raw)
    .replace(/^[A-Z]{6}\+/, '') // Strip PDF subset prefix like ABCDEF+Calibri
    .replace(/[-_,\s]*(Bold\s*Italic|BoldItalic|BoldOblique|Bold|Italic|Oblique|Regular|Medium|Light|SemiBold|Black|Heavy|MT|PSMT|PS)$/i, '')
    .replace(/["']/g, '')
    .trim();
}

export function normalizeFontStyle(bold = false, italic = false) {
  if (bold && italic) return 'bolditalic';
  if (bold) return 'bold';
  if (italic) return 'italic';
  return 'normal';
}

export function formatStyleLabel(style = 'normal') {
  if (style === 'bolditalic') return 'Bold Italic';
  if (style === 'bold') return 'Bold';
  if (style === 'italic') return 'Italic';
  return 'Regular';
}

export function isGenericFont(name = '') {
  return /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-sans-serif|ui-serif|ui-monospace|inherit|initial)$/i.test(name.trim());
}

export function detectScripts(text = '') {
  const sample = String(text || '');
  const detected = [];
  for (const script of SCRIPT_PATTERNS) {
    if (script.regex.test(sample)) detected.push({ id: script.id, label: script.label, fallback: script.fallback });
  }
  return detected;
}

export function hasComplexScript(text = '') {
  const sample = String(text || '');
  return SCRIPT_PATTERNS.some((s) => s.regex.test(sample));
}

export function hasNonLatin1(text = '') {
  return /[^\u0000-\u00FF]/.test(String(text || ''));
}

function readNameTable(view, bytes, tableOffset, tableLength) {
  const names = {};
  if (tableOffset + 6 > bytes.length || tableLength < 6) return names;
  const count = view.getUint16(tableOffset + 2, false);
  const stringOffset = tableOffset + view.getUint16(tableOffset + 4, false);
  for (let i = 0; i < count; i++) {
    const rec = tableOffset + 6 + i * 12;
    if (rec + 12 > bytes.length) break;
    const platformId = view.getUint16(rec, false);
    const nameId = view.getUint16(rec + 6, false);
    const length = view.getUint16(rec + 8, false);
    const offset = stringOffset + view.getUint16(rec + 10, false);
    if (![1, 2, 4, 6, 16, 17].includes(nameId)) continue;
    if (offset + length > bytes.length) continue;
    const slice = bytes.subarray(offset, offset + length);
    let value = '';
    try {
      if (platformId === 3 || platformId === 0) {
        // UTF-16BE
        let s = '';
        for (let j = 0; j + 1 < slice.length; j += 2) {
          s += String.fromCharCode((slice[j] << 8) | slice[j + 1]);
        }
        value = s;
      } else {
        value = new TextDecoder('latin1').decode(slice);
      }
    } catch {
      continue;
    }
    value = value.replace(/\0/g, '').trim();
    if (!value) continue;
    // Prefer Windows Unicode (platformId 3) over MacRoman when already populated.
    if (!names[nameId] || platformId === 3) names[nameId] = value;
  }
  return names;
}

/**
 * Inspect raw TrueType/OpenType binary header, internal `name` table (family,
 * subfamily, full name, PostScript name), and OS/2 table (weight, italic, fsType
 * embedding permissions).
 */
export function inspectFontBinary(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || []);
  if (bytes.length < 12) {
    return { valid: false, format: 'unknown', fsType: null, restricted: false, reason: 'File is too small to be a valid font.' };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sig = view.getUint32(0, false);
  let format = 'unknown';
  if (sig === 0x00010000 || sig === 0x74727565) format = 'ttf';
  else if (sig === 0x4F54544F) format = 'otf'; // 'OTTO'
  else if (sig === 0x74746366) format = 'ttc'; // 'ttcf'
  else if (sig === 0x774F4646) format = 'woff';
  else if (sig === 0x774F4632) format = 'woff2';
  else {
    return { valid: false, format: 'unknown', fsType: null, restricted: false, reason: 'Unrecognized font file signature.' };
  }

  let fsType = null;
  let weightClass = 400;
  let isBold = false;
  let isItalic = false;
  let internalNames = {};

  if (format === 'ttf' || format === 'otf') {
    const numTables = view.getUint16(4, false);
    for (let i = 0; i < numTables; i++) {
      const off = 12 + i * 16;
      if (off + 16 > bytes.length) break;
      const tag = String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
      const tableOffset = view.getUint32(off + 8, false);
      const tableLength = view.getUint32(off + 12, false);
      if (tag === 'OS/2' && tableOffset + 10 <= bytes.length && tableLength >= 10) {
        weightClass = view.getUint16(tableOffset + 4, false) || 400;
        fsType = view.getUint16(tableOffset + 8, false);
        if (tableOffset + 64 <= bytes.length && tableLength >= 64) {
          const fsSelection = view.getUint16(tableOffset + 62, false);
          isItalic = (fsSelection & 0x0001) !== 0;
          isBold = (fsSelection & 0x0020) !== 0 || weightClass >= 600;
        } else {
          isBold = weightClass >= 600;
        }
      } else if (tag === 'name') {
        internalNames = readNameTable(view, bytes, tableOffset, tableLength);
      }
    }
  }

  const familyName = internalNames[16] || internalNames[1] || '';
  const subfamily = internalNames[17] || internalNames[2] || '';
  const postScriptName = internalNames[6] || '';
  const subLower = subfamily.toLowerCase();
  if (/bold/.test(subLower)) isBold = true;
  if (/italic|oblique/.test(subLower)) isItalic = true;
  const detectedStyle = normalizeFontStyle(isBold, isItalic);

  // OpenType spec: bit 1 (0x0002) = Restricted License embedding (must NOT embed).
  const restricted = fsType !== null && (fsType & 0x0002) !== 0 && (fsType & 0x000C) === 0;
  return {
    valid: true,
    format,
    fsType,
    weightClass,
    isBold,
    isItalic,
    detectedStyle,
    familyName,
    subfamily,
    postScriptName,
    restricted,
    reason: restricted
      ? `Restricted License embedding (OS/2 fsType=${fsType}). Unauthorized embedding is blocked.`
      : 'Embedding permitted.',
  };
}

export function getRecommendedFallback(fontName = '') {
  const clean = normalizeFontName(fontName);
  const key = clean.toLowerCase();
  if (FALLBACK_CHAINS[key]) return FALLBACK_CHAINS[key];
  if (/mono|consolas|courier|code/i.test(key)) return ['Liberation Mono'];
  if (/tamil.*serif|serif.*tamil/i.test(key)) return ['Noto Serif Tamil', 'Noto Sans Tamil'];
  if (/tamil|latha|vijaya/i.test(key)) return ['Noto Sans Tamil'];
  if (/cambria|georgia|garamond|palatino/i.test(key)) return ['Caladea', 'Liberation Serif'];
  if (/times|serif/i.test(key)) return ['Liberation Serif', 'Caladea'];
  if (/calibri|aptos|segoe/i.test(key)) return ['Carlito', 'Noto Sans'];
  return ['Liberation Sans', 'Noto Sans'];
}

export function formatFontStack(fontName = '', scripts = []) {
  const primary = getRecommendedFallback(fontName);
  const extra = scripts.flatMap((s) => s.fallback || []);
  const combined = [...primary, ...extra];
  const unique = [...new Set(combined.map((f) => f.trim()).filter(Boolean))];
  return unique.map((f) => (isGenericFont(f) || !/\s/.test(f) ? f : `"${f}"`)).join(', ');
}

/** Check if a font family is bundled offline or user-imported (exact binary embeddable). */
export function isFontAvailableLocally(fontName) {
  const clean = normalizeFontName(fontName);
  if (!clean || isGenericFont(clean)) return true;
  const key = clean.toLowerCase();
  if (userFonts.has(key)) {
    const rec = userFonts.get(key);
    if (rec.restricted) return false;
    return true;
  }
  if (BUNDLED_OFFLINE_FONTS.has(key)) return true;
  return false;
}

/** Check whether a font is available in the user's imported fonts registry. */
export function getUserFontRecord(fontName = '', style = 'normal') {
  const key = normalizeFontName(fontName).toLowerCase();
  const entry = userFonts.get(key);
  if (!entry) return null;
  const variant = entry.variants[style] || entry.variants.normal || Object.values(entry.variants)[0];
  if (!variant) return null;
  return {
    family: entry.name,
    pdfName: entry.name.replace(/[^A-Za-z0-9]/g, '') || 'UserFont',
    style,
    bytes: variant.bytes,
    fsType: variant.fsType,
    restricted: variant.restricted,
    format: variant.format,
    fileName: variant.fileName,
    source: 'imported',
  };
}

/** Register an in-memory font binary directly (used by UI import, hydration & automated tests). */
export function registerImportedFontBytes(familyName, inputBytes, options = {}) {
  const { style: styleOverride = '', fileName = `${familyName}.ttf` } = options;
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  const info = inspectFontBinary(bytes);
  if (!info.valid) throw new Error(info.reason);
  const resolvedFamily = normalizeFontName(familyName || info.familyName) || info.familyName || 'ImportedFont';
  const style = styleOverride || info.detectedStyle || 'normal';
  const key = resolvedFamily.toLowerCase();
  const existing = userFonts.get(key) || { name: resolvedFamily, variants: {}, restricted: false };
  const duplicate = Boolean(existing.variants[style]);
  existing.variants[style] = {
    bytes,
    fsType: info.fsType,
    restricted: info.restricted,
    format: info.format,
    fileName,
    size: bytes.length,
    postScriptName: info.postScriptName || '',
    subfamily: info.subfamily || formatStyleLabel(style),
  };
  existing.restricted = Object.values(existing.variants).some((v) => v.restricted);
  userFonts.set(key, existing);
  return {
    id: `${key}::${style}`,
    family: resolvedFamily,
    style,
    duplicate,
    ...info,
    size: bytes.length,
  };
}

export function clearImportedFonts() {
  userFonts.clear();
}

/** Remove an imported font variant (from both memory and IndexedDB). */
export async function removeImportedFont(familyName, style = null) {
  const key = normalizeFontName(familyName).toLowerCase();
  const entry = userFonts.get(key);
  if (!entry) return false;
  if (style) {
    delete entry.variants[style];
    await deletePersistedFont(`${key}::${style}`).catch(() => {});
    if (!Object.keys(entry.variants).length) {
      userFonts.delete(key);
    } else {
      entry.restricted = Object.values(entry.variants).some((v) => v.restricted);
    }
  } else {
    for (const st of Object.keys(entry.variants)) {
      await deletePersistedFont(`${key}::${st}`).catch(() => {});
    }
    userFonts.delete(key);
  }
  return true;
}

/** Load persisted user-imported fonts from IndexedDB into memory + FontFaceSet. */
export async function hydrateImportedFonts() {
  const saved = await loadPersistedFonts().catch(() => []);
  let loaded = 0;
  for (const rec of saved) {
    try {
      const bytes = rec.bytes instanceof Uint8Array ? rec.bytes : new Uint8Array(rec.bytes);
      const reg = registerImportedFontBytes(rec.family, bytes, {
        style: rec.style,
        fileName: rec.fileName || `${rec.family}.ttf`,
      });
      if (typeof FontFace !== 'undefined' && typeof document !== 'undefined' && document.fonts) {
        try {
          const face = new FontFace(reg.family, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
          await face.load();
          document.fonts.add(face);
        } catch {
          /* Binary registry still works for PDF embedding. */
        }
      }
      loaded += 1;
    } catch {
      /* Skip corrupted entry defensively. */
    }
  }
  return loaded;
}

/** Import a local font file (.ttf, .otf, .woff2, .ttc) into BOTH persistent IndexedDB, binary registry & FontFaceSet. */
export async function importLocalFont(file, familyOverride = '') {
  if (!file) throw new Error('No font file selected.');
  const ext = (file.name || '').split('.').pop()?.toLowerCase();
  if (!['ttf', 'otf', 'woff', 'woff2', 'ttc'].includes(ext)) {
    throw new Error('Unsupported font format. Use TTF, OTF, WOFF2, or TTC.');
  }
  const data = await file.arrayBuffer();
  const bytes = new Uint8Array(data);
  const info = inspectFontBinary(bytes);
  if (!info.valid) throw new Error(info.reason);

  const fallbackName = file.name.replace(/\.[^.]+$/, '').replace(/["']/g, '').trim();
  const chosenFamily = familyOverride || info.familyName || fallbackName;
  const styleFromName = /bold.*italic|bolditalic/i.test(fallbackName)
    ? 'bolditalic'
    : /bold/i.test(fallbackName)
      ? 'bold'
      : /italic|oblique/i.test(fallbackName)
        ? 'italic'
        : '';
  const style = styleFromName || info.detectedStyle || 'normal';
  const registered = registerImportedFontBytes(chosenFamily, bytes, { style, fileName: file.name });

  await savePersistedFont({
    id: registered.id,
    family: registered.family,
    style: registered.style,
    fileName: file.name,
    bytes: bytes.slice(0).buffer,
    size: bytes.length,
    fsType: registered.fsType,
    restricted: registered.restricted,
    format: registered.format,
    updatedAt: Date.now(),
  }).catch(() => {});

  if (typeof FontFace !== 'undefined' && typeof document !== 'undefined' && document.fonts) {
    try {
      const face = new FontFace(registered.family, data.slice(0));
      await face.load();
      document.fonts.add(face);
    } catch {
      /* Binary registry still holds the TTF for PDF embedding. */
    }
  }
  return registered;
}

export function getImportedFonts() {
  return [...userFonts.values()].map((entry) => ({
    name: entry.name,
    restricted: Boolean(entry.restricted),
    variants: Object.keys(entry.variants),
    variantDetails: Object.entries(entry.variants).map(([style, v]) => ({
      style,
      styleLabel: formatStyleLabel(style),
      fileName: v.fileName,
      size: v.size || v.bytes?.length || 0,
      format: v.format,
      restricted: Boolean(v.restricted),
      fsType: v.fsType,
      postScriptName: v.postScriptName || '',
    })),
  }));
}

/**
 * Centralized FontResolver: resolves requested (family, bold, italic) to an exact
 * embeddable TTF specification (imported or bundled SIL-OFL), recording whether it
 * is an exact match, restricted, or substituted.
 */
export function resolveFontSpec(requestedFamily = '', bold = false, italic = false, opts = {}) {
  const { isTamil = false, scriptFont = '', needsCurrency = false } = opts;
  const cleanReq = normalizeFontName(requestedFamily) || (scriptFont || (isTamil ? 'Noto Sans Tamil' : 'Times New Roman'));
  const reqKey = cleanReq.toLowerCase();
  const style = normalizeFontStyle(bold, italic);

  if (scriptFont) {
    const entry = BUNDLED_FONT_FILES[scriptFont.toLowerCase()];
    if (entry) {
      const exactMatch = reqKey === entry.family.toLowerCase();
      return {
        requestedFamily: cleanReq,
        requestedWeight: bold ? 'bold' : 'normal',
        requestedStyle: italic ? 'italic' : 'normal',
        styleKey: style,
        resolvedFamily: entry.family,
        pdfName: entry.pdfName,
        fileName: entry.files[style] || entry.files.normal,
        source: 'bundled',
        exactMatch,
        substituted: !exactMatch,
        restricted: false,
        reason: exactMatch ? `Bundled offline ${entry.family} font.` : `Original font unavailable. ${entry.family} is available as a compatible replacement. Import the original font or switch to Compatible Mode to continue.`,
        bytes: null,
      };
    }
  }

  if (isTamil) {
    const useSerif = /serif/i.test(reqKey);
    const entry = BUNDLED_FONT_FILES[useSerif ? 'noto serif tamil' : 'noto sans tamil'];
    const exactMatch = reqKey === entry.family.toLowerCase();
    return {
      requestedFamily: cleanReq,
      requestedWeight: bold ? 'bold' : 'normal',
      requestedStyle: italic ? 'italic' : 'normal',
      styleKey: style,
      resolvedFamily: entry.family,
      pdfName: entry.pdfName,
      fileName: entry.files[style] || entry.files.normal,
      source: 'bundled',
      exactMatch,
      substituted: !exactMatch,
      restricted: false,
      reason: exactMatch ? 'Bundled offline Tamil font.' : `Original font unavailable. ${entry.family} is available as a compatible replacement. Import the original font or switch to Compatible Mode to continue.`,
      bytes: null,
    };
  }

  // 1. Check user-imported licensed fonts first (exact match).
  const imported = getUserFontRecord(cleanReq, style);
  if (imported) {
    if (imported.restricted) {
      const fb = resolveBundledFallback(cleanReq, style, needsCurrency);
      return {
        requestedFamily: cleanReq,
        requestedWeight: bold ? 'bold' : 'normal',
        requestedStyle: italic ? 'italic' : 'normal',
        styleKey: style,
        resolvedFamily: fb.family,
        pdfName: fb.pdfName,
        fileName: fb.fileName,
        source: 'restricted-fallback',
        exactMatch: false,
        substituted: true,
        restricted: true,
        reason: `Original font "${cleanReq}" forbids embedding (OS/2 fsType=${imported.fsType}); substituted with ${fb.family}.`,
        bytes: null,
      };
    }
    return {
      requestedFamily: cleanReq,
      requestedWeight: bold ? 'bold' : 'normal',
      requestedStyle: italic ? 'italic' : 'normal',
      styleKey: style,
      resolvedFamily: imported.family,
      pdfName: imported.pdfName,
      fileName: imported.fileName,
      source: 'imported',
      exactMatch: true,
      substituted: false,
      restricted: false,
      reason: 'Loaded from user-imported font file.',
      bytes: imported.bytes,
    };
  }

  // 2. Check exact match in bundled offline SIL-OFL fonts.
  const exactBundled = BUNDLED_FONT_FILES[reqKey];
  if (exactBundled) {
    if (needsCurrency && exactBundled.pdfName !== 'NotoSans') {
      const noto = BUNDLED_FONT_FILES['noto sans'];
      return {
        requestedFamily: cleanReq,
        requestedWeight: bold ? 'bold' : 'normal',
        requestedStyle: italic ? 'italic' : 'normal',
        styleKey: style,
        resolvedFamily: noto.family,
        pdfName: noto.pdfName,
        fileName: noto.files[style] || noto.files.normal,
        source: 'bundled',
        exactMatch: false,
        substituted: true,
        restricted: false,
        reason: `Glyph fallback to Noto Sans for currency/math symbols.`,
        bytes: null,
      };
    }
    return {
      requestedFamily: cleanReq,
      requestedWeight: bold ? 'bold' : 'normal',
      requestedStyle: italic ? 'italic' : 'normal',
      styleKey: style,
      resolvedFamily: exactBundled.family,
      pdfName: exactBundled.pdfName,
      fileName: exactBundled.files[style] || exactBundled.files.normal,
      source: 'bundled',
      exactMatch: true,
      substituted: false,
      restricted: false,
      reason: 'Bundled offline with DOCVIEWER.',
      bytes: null,
    };
  }

  // 3. Metric-compatible bundled substitute.
  const fb = resolveBundledFallback(cleanReq, style, needsCurrency);
  return {
    requestedFamily: cleanReq,
    requestedWeight: bold ? 'bold' : 'normal',
    requestedStyle: italic ? 'italic' : 'normal',
    styleKey: style,
    resolvedFamily: fb.family,
    pdfName: fb.pdfName,
    fileName: fb.fileName,
    source: 'bundled-substitute',
    exactMatch: false,
    substituted: true,
    restricted: false,
    reason: SUBSTITUTION_NOTES[reqKey] || `Original font unavailable. ${fb.family} is available as a compatible replacement. Import the original font or switch to Compatible Mode to continue.`,
    bytes: null,
  };
}

function resolveBundledFallback(cleanReq = '', style = 'normal', needsCurrency = false) {
  if (needsCurrency) {
    const noto = BUNDLED_FONT_FILES['noto sans'];
    return { family: noto.family, pdfName: noto.pdfName, fileName: noto.files[style] || noto.files.normal };
  }
  const chain = getRecommendedFallback(cleanReq);
  for (const name of chain) {
    const entry = BUNDLED_FONT_FILES[name.toLowerCase()];
    if (entry) {
      return { family: entry.family, pdfName: entry.pdfName, fileName: entry.files[style] || entry.files.normal };
    }
  }
  const def = BUNDLED_FONT_FILES['liberation sans'];
  return { family: def.family, pdfName: def.pdfName, fileName: def.files[style] || def.files.normal };
}

/**
 * Build a structured, honest font compatibility report showing original font,
 * availability status, replacement font, and potential formatting differences.
 */
export function buildFontCompatibilityReport(analysis) {
  const fonts = Array.isArray(analysis?.fonts) ? analysis.fonts : [];
  const pageMap = analysis?.fontPages || {};
  const rows = fonts.map((name) => {
    const spec = resolveFontSpec(name, false, false);
    return {
      original: name,
      status: spec.restricted ? 'restricted' : spec.exactMatch ? (spec.source === 'imported' ? 'imported' : 'available') : 'substituted',
      replacement: spec.resolvedFamily,
      exactMatch: spec.exactMatch,
      restricted: spec.restricted,
      pages: Array.isArray(pageMap[name]) ? pageMap[name] : [],
      note: spec.reason,
    };
  });
  return {
    rows,
    totalFonts: rows.length,
    exactCount: rows.filter((r) => r.exactMatch).length,
    missingCount: rows.filter((r) => !r.exactMatch).length,
    restrictedCount: rows.filter((r) => r.restricted).length,
    availableCount: rows.filter((r) => r.exactMatch).length,
  };
}

/** Inspect fonts, theme fonts, embedded fonts, scripts and affected pages inside DOCX/PPTX/XLSX. */
export async function analyzeOfficeFonts(file, zipInput = null) {
  const fonts = new Set();
  const fontPages = {};
  const addFontPage = (rawName, pageNum) => {
    const clean = normalizeFontName(rawName);
    if (!clean || clean.startsWith('+') || isGenericFont(clean)) return;
    fonts.add(clean);
    if (pageNum) {
      if (!fontPages[clean]) fontPages[clean] = new Set();
      fontPages[clean].add(pageNum);
    }
  };
  const embedded = [];
  const restricted = [];
  const sampleTextParts = [];
  let zip = zipInput;
  if (!zip) {
    zip = await JSZip.loadAsync(await file.arrayBuffer());
  }

  const fileName = file?.name || '';
  const isPptx = /\.pptx$/i.test(fileName) || Boolean(zip.file('ppt/presentation.xml'));
  const isXlsx = /\.xlsx$/i.test(fileName) || Boolean(zip.file('xl/workbook.xml'));

  const collectAttrFonts = (xml, attrNames, pageNum = 0) => {
    for (const attr of attrNames) {
      const re = new RegExp(`${attr}="([^"]+)"`, 'g');
      let m;
      while ((m = re.exec(xml))) {
        addFontPage(m[1].trim(), pageNum);
      }
    }
  };

  if (isPptx) {
    const themeFiles = Object.keys(zip.files).filter((k) => /^ppt\/theme\/theme\d*\.xml$/i.test(k));
    const slideFiles = Object.keys(zip.files)
      .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
      .sort((a, b) => Number(a.match(/(\d+)/)?.[1] || 0) - Number(b.match(/(\d+)/)?.[1] || 0));
    const masterFonts = new Set();
    for (const path of themeFiles) {
      const xml = await zip.file(path)?.async('string');
      if (xml) {
        const major = xml.match(/<a:majorFont[\s\S]*?<a:latin[^>]*typeface="([^"]+)"/i)?.[1];
        const minor = xml.match(/<a:minorFont[\s\S]*?<a:latin[^>]*typeface="([^"]+)"/i)?.[1];
        if (major) masterFonts.add(major);
        if (minor) masterFonts.add(minor);
      }
    }
    for (let i = 0; i < slideFiles.length; i++) {
      const xml = await zip.file(slideFiles[i])?.async('string');
      if (!xml) continue;
      const before = fonts.size;
      collectAttrFonts(xml, ['typeface'], i + 1);
      if (fonts.size === before) {
        for (const mf of masterFonts) addFontPage(mf, i + 1);
      }
      sampleTextParts.push(xml.replace(/<[^>]+>/g, ' ').slice(0, 4000));
    }
    if (!fonts.size) {
      for (const mf of masterFonts) addFontPage(mf, 1);
    }
  } else if (isXlsx) {
    const stylesXml = await zip.file('xl/styles.xml')?.async('string');
    if (stylesXml) {
      collectAttrFonts(stylesXml, ['val'], 1);
      const fontBlocks = stylesXml.match(/<font\b[\s\S]*?<\/font>/gi) || [];
      for (const blk of fontBlocks) {
        const m = blk.match(/<name[^>]*val="([^"]+)"/i);
        if (m) addFontPage(m[1], 1);
      }
    }
  } else {
    let majorTheme = '';
    let minorTheme = '';
    const docThemeFiles = Object.keys(zip.files).filter((k) => /^word\/theme\/theme\d*\.xml$/i.test(k));
    for (const path of docThemeFiles) {
      const xml = await zip.file(path)?.async('string');
      if (!xml) continue;
      majorTheme = majorTheme || xml.match(/<a:majorFont[\s\S]*?<a:latin[^>]*typeface="([^"]+)"/i)?.[1] || '';
      minorTheme = minorTheme || xml.match(/<a:minorFont[\s\S]*?<a:latin[^>]*typeface="([^"]+)"/i)?.[1] || '';
    }
    const fontTable = await zip.file('word/fontTable.xml')?.async('string');
    if (fontTable) {
      const embedMatches = fontTable.match(/<w:embed(?:Regular|Bold|Italic|BoldItalic)\b[^>]*>/g) || [];
      for (const tag of embedMatches) {
        embedded.push(tag);
        if (/subsetted="1"|embedSystemFonts/i.test(tag)) restricted.push(tag);
      }
    }
    const stylesXml = await zip.file('word/styles.xml')?.async('string');
    const docXml = await zip.file('word/document.xml')?.async('string');
    if (docXml) {
      // Split roughly by manual page breaks to report accurate affected page numbers.
      const segments = docXml.split(/<w:br[^>]*w:type="page"[^>]*\/?>/i);
      for (let pi = 0; pi < segments.length; pi++) {
        collectAttrFonts(segments[pi], ['w:ascii', 'w:hAnsi', 'w:cs', 'w:eastAsia'], pi + 1);
      }
      sampleTextParts.push(docXml.replace(/<[^>]+>/g, ' ').slice(0, 12000));
    }
    if (stylesXml) {
      collectAttrFonts(stylesXml, ['w:ascii', 'w:hAnsi', 'w:cs', 'w:eastAsia'], 1);
    }
    if (majorTheme && docXml && /Theme="major/i.test(docXml)) addFontPage(majorTheme, 1);
    if (minorTheme && (!fonts.size || (docXml && /Theme="minor/i.test(docXml)))) addFontPage(minorTheme, 1);
  }

  const allFonts = [...fonts].filter(Boolean).sort();
  const missing = [];
  const available = [];
  const substitutions = [];
  const fontPagesOut = {};
  const restrictedList = [];

  for (const name of allFonts) {
    fontPagesOut[name] = fontPages[name] ? [...fontPages[name]].sort((a, b) => a - b) : [];
    const spec = resolveFontSpec(name, false, false);
    if (spec.restricted) {
      restrictedList.push(name);
      missing.push(name);
      substitutions.push({ from: name, to: spec.resolvedFamily, pages: fontPagesOut[name], reason: spec.reason, restricted: true });
    } else if (spec.exactMatch) {
      available.push(name);
    } else {
      missing.push(name);
      substitutions.push({ from: name, to: spec.resolvedFamily, pages: fontPagesOut[name], reason: spec.reason, restricted: false });
    }
  }

  const scripts = detectScripts(sampleTextParts.join(' '));
  return {
    fonts: allFonts,
    available,
    missing,
    restrictedFonts: restrictedList,
    substitutions,
    fontPages: fontPagesOut,
    embeddedCount: embedded.length,
    restrictedCount: restricted.length + restrictedList.length,
    scripts,
    warning: missing.length
      ? `${missing.length} original font(s) unavailable. Compatible replacement fonts are ready to use if you convert in Compatible Mode.`
      : '',
  };
}

/** Inspect fonts declared in a PDF (using an already-opened pdfjs doc). */
export async function analyzePdfFonts(pdfDoc, maxPages = 10) {
  const fonts = new Set();
  const fontPages = {};
  const sampleTextParts = [];
  const limit = Math.min(pdfDoc?.numPages || 0, maxPages);
  for (let n = 1; n <= limit; n++) {
    const page = await pdfDoc.getPage(n);
    try {
      const content = await page.getTextContent();
      const styles = content?.styles || {};
      for (const info of Object.values(styles)) {
        const raw = info?.fontFamily || '';
        const clean = normalizeFontName(raw);
        if (clean && !isGenericFont(clean)) {
          fonts.add(clean);
          if (!fontPages[clean]) fontPages[clean] = new Set();
          fontPages[clean].add(n);
        }
      }
      const txt = (content?.items || []).map((i) => i.str || '').join(' ');
      if (txt) sampleTextParts.push(txt.slice(0, 2000));
    } finally {
      page.cleanup();
    }
  }
  const allFonts = [...fonts].sort();
  const available = [];
  const missing = [];
  const substitutions = [];
  const fontPagesOut = {};
  for (const name of allFonts) {
    fontPagesOut[name] = fontPages[name] ? [...fontPages[name]].sort((a, b) => a - b) : [];
    const spec = resolveFontSpec(name, false, false);
    if (spec.exactMatch) {
      available.push(name);
    } else {
      missing.push(name);
      substitutions.push({ from: name, to: spec.resolvedFamily, pages: fontPagesOut[name], reason: spec.reason, restricted: spec.restricted });
    }
  }
  const scripts = detectScripts(sampleTextParts.join(' '));
  return {
    fonts: allFonts,
    available,
    missing,
    substitutions,
    fontPages: fontPagesOut,
    scripts,
    warning: missing.length
      ? `${missing.length} original font(s) unavailable offline. Compatible fonts will be used.`
      : '',
  };
}
