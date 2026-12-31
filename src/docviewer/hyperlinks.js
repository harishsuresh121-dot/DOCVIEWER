// Centralized, security-hardened hyperlink detection, validation, classification,
// and cross-platform opening engine for DOCVIEWER.
// Strict scheme allowlist: https:, http:, mailto:, tel:, sms: ONLY.
// Blocks javascript:, data:, file:, blob:, vbscript:, intent:, and arbitrary commands.
import { Capacitor, registerPlugin } from '@capacitor/core';

const ExternalLink = registerPlugin('ExternalLink');

export const ALLOWED_SCHEMES = new Set(['https:', 'http:', 'mailto:', 'tel:', 'sms:']);

const APP_RULES = [
  { id: 'youtube', label: 'YouTube', hosts: /(^|\.)(youtube\.com|youtu\.be|m\.youtube\.com)$/i },
  { id: 'instagram', label: 'Instagram', hosts: /(^|\.)(instagram\.com|instagr\.am)$/i },
  { id: 'whatsapp', label: 'WhatsApp', hosts: /(^|\.)(wa\.me|whatsapp\.com|api\.whatsapp\.com|chat\.whatsapp\.com)$/i },
  { id: 'telegram', label: 'Telegram', hosts: /(^|\.)(t\.me|telegram\.me|telegram\.org)$/i },
  { id: 'facebook', label: 'Facebook', hosts: /(^|\.)(facebook\.com|fb\.com|fb\.watch|m\.facebook\.com)$/i },
  { id: 'linkedin', label: 'LinkedIn', hosts: /(^|\.)(linkedin\.com|lnkd\.in)$/i },
  { id: 'maps', label: 'Google Maps', hosts: /(^|\.)(maps\.app\.goo\.gl|maps\.google\.[a-z.]+|goo\.gl)$/i, pathCheck: (u) => /^goo\.gl$/i.test(u.hostname) ? /\/maps/i.test(u.pathname) : true },
  { id: 'drive', label: 'Google Drive', hosts: /(^|\.)drive\.google\.com$/i },
  { id: 'meet', label: 'Google Meet', hosts: /(^|\.)meet\.google\.com$/i },
  { id: 'zoom', label: 'Zoom', hosts: /(^|\.)zoom\.us$/i },
  { id: 'github', label: 'GitHub', hosts: /(^|\.)github\.com$/i },
];

// Conservative TLD allowlist prevents ordinary numbers/versions/filenames from being misread as links.
const COMMON_TLDS = 'com|org|net|edu|gov|in|co\\.in|io|ai|app|dev|me|be|ly|gl|us|uk|de|fr|jp|au|ca|info|biz|tv|gg|cc|xyz|tech|online|site|store|cloud';
const PLAIN_LINK_RE = new RegExp(
  [
    // Explicit mailto:, tel:, sms:
    '\\b(?:mailto:[A-Z0-9._%+\\-]+@[A-Z0-9.\\-]+\\.[A-Z]{2,}|(?:tel|sms):\\+?[0-9][0-9\\-() ]{5,}[0-9])',
    // Explicit http(s):// URLs
    'https?:\\/\\/[^\\s<>"\'\\)\\]]+',
    // www. links
    '\\bwww\\.[A-Z0-9][A-Z0-9.\\-]*\\.[A-Z]{2,}(?:\\/[^\\s<>"\'\\)\\]]*)?',
    // Standalone email addresses
    '\\b[A-Z0-9._%+\\-]+@[A-Z0-9.\\-]+\\.[A-Z]{2,}\\b',
    // Bare domains with recognized TLDs (not preceded by @, /, or word chars)
    `(?<![@/\\w])(?:[A-Z0-9](?:[A-Z0-9\\-]{0,61}[A-Z0-9])?\\.)+(?:${COMMON_TLDS})(?:\\/[^\\s<>"\'\\)\\]]*)?\\b`,
  ].join('|'),
  'gi',
);

const TRAILING_PUNCT_RE = /[.,;:!?'"]+$/;

export function classifyDestination(parsedUrl) {
  if (!parsedUrl) return { id: 'web', label: 'Website' };
  const scheme = parsedUrl.protocol;
  if (scheme === 'mailto:') return { id: 'email', label: 'Email App' };
  if (scheme === 'tel:') return { id: 'phone', label: 'Phone Dialer' };
  if (scheme === 'sms:') return { id: 'sms', label: 'Messages App' };
  for (const rule of APP_RULES) {
    if (rule.hosts.test(parsedUrl.hostname) && (!rule.pathCheck || rule.pathCheck(parsedUrl))) {
      return { id: rule.id, label: rule.label };
    }
  }
  return { id: 'web', label: 'Web Browser' };
}

/**
 * Validate and normalize an untrusted link. Rejects any disallowed or malformed scheme.
 */
export function normalizeSafeUrl(rawInput) {
  if (typeof rawInput !== 'string') return { ok: false, reason: 'Empty link.' };
  const raw = rawInput.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!raw) return { ok: false, reason: 'Empty link.' };

  // Block explicit dangerous schemes immediately before adding any default protocol.
  const schemeMatch = raw.match(/^([a-zA-Z][a-zA-Z0-9+.\-]*):/);
  if (schemeMatch) {
    const scheme = `${schemeMatch[1].toLowerCase()}:`;
    if (!ALLOWED_SCHEMES.has(scheme)) {
      return { ok: false, reason: `Blocked unsupported or unsafe link scheme (${scheme}).`, scheme };
    }
  }

  let candidate = raw;
  if (!schemeMatch) {
    if (/^[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}$/i.test(raw)) {
      candidate = `mailto:${raw}`;
    } else if (/^www\./i.test(raw)) {
      candidate = `https://${raw}`;
    } else if (/^[a-z0-9](?:[a-z0-9\-]{0,61}[a-z0-9])?(?:\.[a-z0-9\-]+)+(?:[/?#].*)?$/i.test(raw)) {
      candidate = `https://${raw}`;
    } else {
      return { ok: false, reason: 'Invalid URL format.' };
    }
  }

  if (candidate.toLowerCase().startsWith('tel:') || candidate.toLowerCase().startsWith('sms:')) {
    const prefix = candidate.slice(0, 4).toLowerCase();
    const num = candidate.slice(4).replace(/[^\d+]/g, '');
    if (num.replace(/\D/g, '').length < 3) {
      return { ok: false, reason: 'Invalid phone number.' };
    }
    const cleanUrl = `${prefix}${num}`;
    return {
      ok: true,
      url: cleanUrl,
      scheme: prefix,
      host: num,
      app: prefix === 'tel:' ? { id: 'phone', label: 'Phone Dialer' } : { id: 'sms', label: 'Messages App' },
    };
  }

  try {
    const parsed = new URL(candidate);
    if (!ALLOWED_SCHEMES.has(parsed.protocol)) {
      return { ok: false, reason: `Blocked scheme (${parsed.protocol}).`, scheme: parsed.protocol };
    }
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.hostname.includes('.')) {
      return { ok: false, reason: 'Invalid website domain.' };
    }
    if (parsed.username || parsed.password) {
      // Flag embedded credentials as potentially deceptive.
      return {
        ok: true,
        url: parsed.href,
        scheme: parsed.protocol,
        host: parsed.hostname,
        app: classifyDestination(parsed),
        suspicious: true,
        suspiciousReason: 'This link contains embedded credentials.',
      };
    }
    return {
      ok: true,
      url: parsed.href,
      scheme: parsed.protocol,
      host: parsed.hostname || parsed.pathname,
      app: classifyDestination(parsed),
    };
  } catch {
    return { ok: false, reason: 'Malformed link.' };
  }
}

/** Detect when displayed text looks like a different domain/URL than the real destination. */
export function isMisleadingLink(displayText = '', targetUrl = '') {
  const txt = String(displayText || '').trim();
  if (!txt || !targetUrl) return false;
  const target = normalizeSafeUrl(targetUrl);
  if (!target.ok || (target.scheme !== 'http:' && target.scheme !== 'https:')) return false;
  if (!/(?:https?:\/\/|www\.|[a-z0-9\-]+\.(?:com|org|net|edu|gov|in|io|app|co)\b)/i.test(txt)) {
    return false;
  }
  const shown = normalizeSafeUrl(txt);
  if (!shown.ok || (shown.scheme !== 'http:' && shown.scheme !== 'https:')) return false;
  const a = shown.host.toLowerCase().replace(/^www\./, '');
  const b = target.host.toLowerCase().replace(/^www\./, '');
  return a !== b && !b.endsWith(`.${a}`);
}

/**
 * Safely tokenize plain text into regular text segments and clickable link segments.
 * Preserves exact original text and avoids false positives on numbers/account IDs.
 */
export function detectPlainTextLinks(text = '') {
  const str = String(text || '');
  if (!str) return [];
  const parts = [];
  let lastIndex = 0;
  PLAIN_LINK_RE.lastIndex = 0;
  let match;
  while ((match = PLAIN_LINK_RE.exec(str)) !== null) {
    let raw = match[0];
    let trimLen = 0;
    const trail = raw.match(TRAILING_PUNCT_RE);
    if (trail) {
      trimLen = trail[0].length;
      raw = raw.slice(0, -trimLen);
    }
    const start = match.index;
    const end = start + raw.length;
    if (start > lastIndex) {
      parts.push({ type: 'text', text: str.slice(lastIndex, start) });
    }
    const check = normalizeSafeUrl(raw);
    if (check.ok) {
      parts.push({
        type: 'link',
        text: raw,
        url: check.url,
        scheme: check.scheme,
        host: check.host,
        app: check.app,
      });
    } else {
      parts.push({ type: 'text', text: raw });
    }
    lastIndex = end;
  }
  if (lastIndex < str.length) {
    parts.push({ type: 'text', text: str.slice(lastIndex) });
  }
  return parts;
}

/**
 * Parse a safe Excel HYPERLINK("url", "label") formula without executing arbitrary formulas.
 */
export function parseSafeExcelHyperlinkFormula(formula = '') {
  if (typeof formula !== 'string') return null;
  const m = formula.trim().match(/^=?HYPERLINK\(\s*"([^"]+)"(?:\s*,\s*"([^"]*)")?\s*\)$/i);
  if (!m) return null;
  const rawTarget = m[1].trim();
  const label = m[2] !== undefined ? m[2] : rawTarget;
  if (rawTarget.startsWith('#')) {
    return { internal: true, target: rawTarget.slice(1), label };
  }
  const checked = normalizeSafeUrl(rawTarget);
  if (!checked.ok) return null;
  return { internal: false, url: checked.url, host: checked.host, app: checked.app, label };
}

/**
 * Open a validated hyperlink via native OS handler (Android/iOS) or safe new-tab anchor (Web/PWA).
 * Never auto-opens; always call only from an intentional user gesture.
 */
export async function openExternalLink(rawUrl) {
  const checked = normalizeSafeUrl(rawUrl);
  if (!checked.ok) {
    return { ok: false, reason: checked.reason };
  }

  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    try {
      await ExternalLink.openUrl({ url: checked.url });
      return { ok: true, url: checked.url, via: 'android-native', app: checked.app };
    } catch (err) {
      return { ok: false, reason: err?.message || 'Could not open this link.' };
    }
  }

  // iOS (WKWebView) and Web/PWA: safe anchor / window.open preserving current document & scroll state.
  if (typeof document !== 'undefined') {
    const a = document.createElement('a');
    a.href = checked.url;
    if (checked.scheme === 'http:' || checked.scheme === 'https:') {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
    document.body.appendChild(a);
    a.click();
    a.remove();
    return { ok: true, url: checked.url, via: Capacitor.isNativePlatform() ? 'ios-system' : 'web', app: checked.app };
  }

  return { ok: false, reason: 'No link handler available in this environment.' };
}
