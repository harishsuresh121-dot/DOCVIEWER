import CFB from 'cfb';
import { translate } from './i18n';

// Best-effort readers for the older binary Office formats (.doc, .ppt).
// They extract real content (Word piece-table text and PowerPoint text atoms)
// so legacy files can be previewed and converted without external services.

const CP1252 = {
  0x80: '\u20ac', 0x82: '\u201a', 0x83: '\u0192', 0x84: '\u201e', 0x85: '\u2026', 0x86: '\u2020', 0x87: '\u2021',
  0x88: '\u02c6', 0x89: '\u2030', 0x8a: '\u0160', 0x8b: '\u2039', 0x8c: '\u0152', 0x8e: '\u017d',
  0x91: '\u2018', 0x92: '\u2019', 0x93: '\u201c', 0x94: '\u201d', 0x95: '\u2022', 0x96: '\u2013', 0x97: '\u2014',
  0x98: '\u02dc', 0x99: '\u2122', 0x9a: '\u0161', 0x9b: '\u203a', 0x9c: '\u0153', 0x9e: '\u017e', 0x9f: '\u0178',
};

const u16 = (bytes, offset) => (bytes[offset] | (bytes[offset + 1] << 8)) & 0xffff;
const u32 = (bytes, offset) =>
  (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;

function decodeCp1252(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    const code = bytes[i];
    out += (code >= 0x80 && code <= 0x9f && CP1252[code]) || String.fromCharCode(code);
  }
  return out;
}

function decodeUtf16(bytes) {
  if (typeof TextDecoder === 'function') {
    try {
      return new TextDecoder('utf-16le').decode(bytes);
    } catch {
      /* Fall through to the manual decoder. */
    }
  }
  let out = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) out += String.fromCharCode(u16(bytes, i));
  return out;
}

async function readContainer(blob) {
  const data = new Uint8Array(await blob.arrayBuffer());
  if (data.length < 8 || data[0] !== 0xd0 || data[1] !== 0xcf || data[2] !== 0x11 || data[3] !== 0xe0) {
    throw new Error(translate('viewer.legacyError'));
  }
  try {
    return CFB.read(data, { type: 'array' });
  } catch {
    throw new Error(translate('viewer.legacyError'));
  }
}

function streamBytes(container, name) {
  const entry = CFB.find(container, name);
  if (!entry?.content) return null;
  return entry.content instanceof Uint8Array ? entry.content : Uint8Array.from(entry.content);
}

function cleanWordText(value) {
  return String(value || '')
    .replace(/\r/g, '\n')
    .replace(/\u0007/g, '\t')
    .replace(/[\u000b\u000c]/g, '\n')
    .replace(/\u001e/g, '-')
    .replace(/\u001f/g, '')
    // Field codes: 0x13 instruction 0x14 result 0x15; keep the result.
    .replace(/\u0013[^\u0014\u0015]*\u0014/g, '')
    .replace(/[\u0013\u0014\u0015]/g, '')
    .replace(/[\u0000-\u0006\u0008\u000e-\u0012\u0016-\u001d]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function readPieceTable(word, table) {
  if (!table || word.length < 0x1aa || table.length < 5) return '';
  const fcClx = u32(word, 0x01a2);
  const lcbClx = u32(word, 0x01a6);
  if (!lcbClx || fcClx + lcbClx > table.length) return '';
  let pos = fcClx;
  const end = fcClx + lcbClx;
  while (pos < end) {
    const marker = table[pos];
    if (marker === 1) {
      if (pos + 3 > end) break;
      pos += 3 + u16(table, pos + 1);
    } else if (marker === 2) {
      if (pos + 5 > end) break;
      const length = u32(table, pos + 1);
      const start = pos + 5;
      if (start + length > end || length < 4) break;
      const pieces = Math.floor((length - 4) / 12);
      if (pieces < 1) break;
      const cps = [];
      for (let i = 0; i <= pieces; i += 1) cps.push(u32(table, start + i * 4));
      const pcdBase = start + (pieces + 1) * 4;
      let out = '';
      for (let i = 0; i < pieces; i += 1) {
        const pcd = pcdBase + i * 8;
        if (pcd + 8 > start + length) break;
        const raw = u32(table, pcd + 2);
        const chars = cps[i + 1] - cps[i];
        if (!Number.isFinite(chars) || chars <= 0 || chars > 50000000) continue;
        const compressed = (raw & 0x40000000) !== 0;
        const base = raw & 0x3fffffff;
        const fc = compressed ? Math.floor(base / 2) : base;
        const byteCount = chars * (compressed ? 1 : 2);
        if (fc + byteCount > word.length) continue;
        out += compressed ? decodeCp1252(word.subarray(fc, fc + byteCount)) : decodeUtf16(word.subarray(fc, fc + byteCount));
      }
      return out;
    } else {
      break;
    }
  }
  return '';
}

function heuristicWordText(word) {
  const lines = [];
  const seen = new Set();
  const push = (value) => {
    const text = value.replace(/\s+/g, ' ').trim();
    if (text.length >= 4 && !seen.has(text)) {
      seen.add(text);
      lines.push(text);
    }
  };
  for (let offset = 0; offset < 2; offset += 1) {
    let run = '';
    for (let i = offset; i + 1 < word.length; i += 2) {
      const code = word[i] | (word[i + 1] << 8);
      const printable = code >= 32 && code !== 0xffff && code !== 0xfffe && !(code >= 0xd800 && code <= 0xdfff);
      if (printable) run += String.fromCharCode(code);
      else {
        if (run.length >= 6) push(run);
        run = '';
      }
    }
    if (run.length >= 6) push(run);
  }
  let run = '';
  for (let i = 0; i < word.length; i += 1) {
    const code = word[i];
    if ((code >= 32 && code < 127) || code === 9 || code === 10 || code === 13 || (code >= 160 && code !== 255)) {
      run += decodeCp1252(word.subarray(i, i + 1));
    } else {
      if (run.length >= 12) push(run);
      run = '';
    }
  }
  if (run.length >= 12) push(run);
  return lines.join('\n');
}

export async function extractLegacyDoc(blob) {
  const cfb = await readContainer(blob);
  const word = streamBytes(cfb, 'WordDocument');
  if (!word || word.length < 0x20) throw new Error(translate('viewer.legacyError'));
  const flags = u16(word, 0x0a);
  const table = streamBytes(cfb, flags & 0x0200 ? '1Table' : '0Table') || streamBytes(cfb, '0Table') || streamBytes(cfb, '1Table');
  let raw = readPieceTable(word, table);
  if (!raw.trim()) {
    const nFib = u16(word, 2);
    if (nFib < 101) {
      const fcMin = u32(word, 0x18);
      const fcMac = u32(word, 0x1c);
      if (fcMin < fcMac && fcMac <= word.length && fcMac - fcMin > 0) raw = decodeCp1252(word.subarray(fcMin, fcMac));
    }
  }
  let text = cleanWordText(raw);
  if (!text) text = cleanWordText(heuristicWordText(word));
  if (!text) throw new Error(translate('viewer.legacyError'));
  return text;
}

function cleanPptText(parts) {
  const pieces = parts
    .map((part) => String(part || '').replace(/\r/g, '\n').replace(/[\u000b\u000c]/g, '\n'))
    .map((part) => part.replace(/[\u0000-\u0008\u000e-\u001f]/g, '').trim())
    .filter(Boolean);
  return pieces
    .join('\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function collectPptText(bytes, start, end, sink) {
  let pos = start;
  let guard = 0;
  while (pos + 8 <= end && guard < 200000) {
    guard += 1;
    const verInst = u16(bytes, pos);
    const recType = u16(bytes, pos + 2);
    const recLen = u32(bytes, pos + 4);
    const recVer = verInst & 0x000f;
    const bodyStart = pos + 8;
    if (bodyStart + recLen > end + 8) {
      // Tolerate truncated records by clamping to the known container.
      if (bodyStart >= end) break;
    }
    let bodyEnd = Math.min(end, bodyStart + recLen);
    if (bodyEnd < bodyStart) bodyEnd = bodyStart;
    if (recVer === 0x0f) {
      collectPptText(bytes, bodyStart, bodyEnd, sink);
    } else if (recType === 4000) {
      sink.push(decodeUtf16(bytes.subarray(bodyStart, bodyEnd)));
    } else if (recType === 4008) {
      sink.push(decodeCp1252(bytes.subarray(bodyStart, bodyEnd)));
    }
    if (bodyEnd <= pos) break;
    pos = bodyEnd;
  }
}

export async function extractLegacyPpt(blob) {
  const cfb = await readContainer(blob);
  const stream = streamBytes(cfb, 'PowerPoint Document');
  if (!stream || stream.length < 8) throw new Error(translate('viewer.legacyError'));
  const slides = [];
  let pos = 0;
  let guard = 0;
  while (pos + 8 <= stream.length && guard < 100000) {
    guard += 1;
    const verInst = u16(stream, pos);
    const recType = u16(stream, pos + 2);
    const recLen = u32(stream, pos + 4);
    const recVer = verInst & 0x000f;
    const bodyStart = pos + 8;
    let bodyEnd = Math.min(stream.length, bodyStart + recLen);
    if (bodyEnd <= pos) break;
    if ((recType === 1006 || recType === 1008) && recVer === 0x0f) {
      const parts = [];
      collectPptText(stream, bodyStart, bodyEnd, parts);
      const text = cleanPptText(parts);
      if (text) slides.push(text);
    }
    pos = bodyEnd;
  }
  if (!slides.length) {
    const parts = [];
    collectPptText(stream, 0, stream.length, parts);
    const text = cleanPptText(parts);
    if (text) slides.push(text);
  }
  if (!slides.length) throw new Error(translate('viewer.legacyError'));
  return { slides, text: slides.join('\n\n') };
}
