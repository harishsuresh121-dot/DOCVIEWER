// Pure JS spreadsheet model builder (zero React/JSX dependency so Node tests import directly).
import { detectPlainTextLinks, normalizeSafeUrl, parseSafeExcelHyperlinkFormula } from './hyperlinks.js';

export function columnLetter(index) {
  let name = '';
  let n = index;
  while (n >= 0) {
    name = String.fromCharCode((n % 26) + 65) + name;
    n = Math.floor(n / 26) - 1;
  }
  return name;
}

export function parseInternalSheetTarget(target = '') {
  const clean = String(target || '').replace(/^#/, '').trim();
  if (!clean) return null;
  const bang = clean.indexOf('!');
  if (bang < 0) return { sheetName: null, cellRef: clean.toUpperCase() };
  const sheetName = clean.slice(0, bang).replace(/^'|'$/g, '');
  const cellRef = clean.slice(bang + 1).replace(/\$/g, '').toUpperCase();
  return { sheetName, cellRef };
}

export function buildSheetModel(worksheet, XLSX) {
  const ref = worksheet?.['!ref'];
  if (!ref) {
    return {
      rows: [],
      links: new Map(),
      colCount: 0,
      totalRows: 0,
      merges: [],
      mergeMap: new Map(),
      skipSet: new Set(),
      colWidths: [],
    };
  }
  const range = XLSX.utils.decode_range(ref);
  const totalRows = Math.max(0, range.e.r - range.s.r + 1);
  const colCount = Math.max(0, range.e.c - range.s.c + 1);

  const rows = [];
  const links = new Map();
  for (let r = range.s.r; r <= range.e.r; r += 1) {
    const row = new Array(colCount).fill('');
    for (let c = range.s.c; c <= range.e.c; c += 1) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = worksheet[addr];
      if (!cell) continue;
      const lr = r - range.s.r;
      const lc = c - range.s.c;
      const key = `${lr}:${lc}`;

      let text = '';
      if (cell.w !== undefined && cell.w !== null) text = String(cell.w);
      else if (cell.v !== undefined && cell.v !== null) text = String(cell.v);

      // 1. Native Excel hyperlink property (cell.l.Target)
      if (cell.l?.Target) {
        const rawTarget = String(cell.l.Target).trim();
        if (rawTarget.startsWith('#')) {
          const internal = parseInternalSheetTarget(rawTarget);
          if (internal) links.set(key, { internal: true, ...internal, label: text || rawTarget });
        } else {
          const check = normalizeSafeUrl(rawTarget);
          if (check.ok) links.set(key, { internal: false, url: check.url, app: check.app, host: check.host, label: text || check.url });
        }
      } else if (cell.f && /^=?HYPERLINK\(/i.test(cell.f)) {
        // 2. Safe HYPERLINK("url", "label") formula without executing arbitrary formulas
        const parsed = parseSafeExcelHyperlinkFormula(cell.f);
        if (parsed) {
          if (parsed.internal) {
            const internal = parseInternalSheetTarget(parsed.target);
            if (internal) links.set(key, { internal: true, ...internal, label: text || parsed.label });
          } else {
            links.set(key, { internal: false, url: parsed.url, app: parsed.app, host: parsed.host, label: text || parsed.label });
          }
          if (!text && parsed.label) text = parsed.label;
        }
      } else if (text) {
        // 3. Auto-detected single plain-text link inside cell (never misclassifying ordinary numbers)
        const parts = detectPlainTextLinks(text);
        const linkPart = parts.find((p) => p.type === 'link');
        if (linkPart) {
          links.set(key, { internal: false, url: linkPart.url, app: linkPart.app, host: linkPart.host, label: text });
        }
      }

      row[lc] = text;
    }
    rows.push(row);
  }

  const merges = Array.isArray(worksheet['!merges']) ? worksheet['!merges'] : [];
  const mergeMap = new Map();
  const skipSet = new Set();
  for (const m of merges) {
    const sr = m.s.r - range.s.r;
    const sc = m.s.c - range.s.c;
    const rowSpan = Math.max(1, m.e.r - m.s.r + 1);
    const colSpan = Math.max(1, m.e.c - m.s.c + 1);
    mergeMap.set(`${sr}:${sc}`, { rowSpan, colSpan });
    for (let r = sr; r < sr + rowSpan; r += 1) {
      for (let c = sc; c < sc + colSpan; c += 1) {
        if (r !== sr || c !== sc) skipSet.add(`${r}:${c}`);
      }
    }
  }

  const colWidths = new Array(colCount).fill(92);
  const sampleLimit = Math.min(rows.length, 120);
  for (let c = 0; c < colCount; c += 1) {
    let maxLen = 4;
    for (let r = 0; r < sampleLimit; r += 1) {
      const val = rows[r]?.[c] || '';
      if (val.length > maxLen) maxLen = val.length;
    }
    colWidths[c] = Math.min(340, Math.max(88, Math.round(maxLen * 8.2 + 24)));
  }

  return { rows, links, colCount, totalRows, merges, mergeMap, skipSet, colWidths };
}
