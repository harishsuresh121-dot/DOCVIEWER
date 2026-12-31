// Sanitizes illegal XML 1.0 characters (such as \x01 / &#1; / &#x1; / \x00 / \x0B / \x0C)
// found in real-world DOCX/PPTX/XLSX archives produced by scripts or legacy editors,
// preventing browser DOMParser "PCDATA invalid Char value N" parser errors.
import JSZip from 'jszip';

// Raw XML 1.0 disallowed characters (keeps \t=0x09, \n=0x0A, \r=0x0D and all valid Unicode).
const INVALID_RAW_XML_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

// Numeric character references for disallowed XML 1.0 characters (decimal & hex, optional leading zeros).
const INVALID_XML_ENTITY_RE = /&#0*(?:[0-8]|1[124-9]|2[0-9]|3[01]);|&#[xX]0*(?:[0-8bBcCeEfF]|1[0-9a-fA-F]);/g;

/** Strip illegal XML 1.0 control characters and numeric references while preserving valid text/Unicode. */
export function sanitizeXmlString(xmlString = '') {
  if (typeof xmlString !== 'string' || !xmlString) return '';
  return xmlString
    .replace(INVALID_RAW_XML_RE, '')
    .replace(INVALID_XML_ENTITY_RE, '');
}

/** Check if an XML string contains any illegal XML 1.0 characters or entities. */
export function hasInvalidXmlChars(xmlString = '') {
  if (typeof xmlString !== 'string' || !xmlString) return false;
  INVALID_RAW_XML_RE.lastIndex = 0;
  INVALID_XML_ENTITY_RE.lastIndex = 0;
  return INVALID_RAW_XML_RE.test(xmlString) || INVALID_XML_ENTITY_RE.test(xmlString);
}

/** Parse an XML string safely after stripping illegal XML 1.0 control characters. */
export function safeParseXml(xmlString = '') {
  if (typeof DOMParser === 'undefined') {
    throw new Error('XML parser unavailable in this environment.');
  }
  const clean = sanitizeXmlString(xmlString);
  const doc = new DOMParser().parseFromString(clean, 'application/xml');
  const parserError = doc.getElementsByTagName('parsererror')[0];
  if (parserError) {
    // Strip stray lone ampersands or malformed numeric refs only as a second fallback.
    const repaired = clean.replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, '&amp;');
    const retry = new DOMParser().parseFromString(repaired, 'application/xml');
    if (retry.getElementsByTagName('parsererror')[0]) {
      const msg = (parserError.textContent || 'Invalid XML inside document.').replace(/\s+/g, ' ').trim();
      throw new Error(`Could not read document XML: ${msg}`);
    }
    return retry;
  }
  return doc;
}

/**
 * Sanitize all XML/RELS entries inside an already-loaded JSZip archive in place
 * so callers parse OOXML archives ONCE instead of multiple times.
 */
export async function sanitizeZipInPlace(zip) {
  let dirty = false;
  const names = Object.keys(zip.files).filter((name) => !zip.files[name].dir && /\.(xml|rels)$/i.test(name));
  for (const name of names) {
    const raw = await zip.file(name).async('string');
    if (hasInvalidXmlChars(raw)) {
      zip.file(name, sanitizeXmlString(raw));
      dirty = true;
    }
  }
  return { zip, dirty };
}

/**
 * Inspect an OOXML ZIP archive (DOCX/PPTX/XLSX) and sanitize any XML/RELS entries
 * containing illegal XML 1.0 control characters. Returns the original ArrayBuffer
 * untouched if every entry is already clean (fast path).
 */
export async function sanitizeOoxmlZipBytes(arrayBuffer) {
  const zip = await JSZip.loadAsync(arrayBuffer);
  const { dirty } = await sanitizeZipInPlace(zip);
  if (!dirty) return arrayBuffer;
  return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
}
