import { Capacitor, registerPlugin } from '@capacitor/core';

const PREFS_KEY = 'docviewer-prefs';
const USAGE_KEY = 'docviewer-tool-usage';
const LOCK_KEY = 'docviewer-app-lock';
const BIOMETRIC_KEY = 'docviewer-biometric-id';

const NativeBiometric = registerPlugin('DocViewerBiometric');

function isNativePlatform() {
  try {
    if (typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform?.()) return true;
    if (typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.()) return true;
    return false;
  } catch {
    return false;
  }
}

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

/* ---------- Local app lock (PIN) ---------- */

function bytesToBase64(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function randomBytes(length) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

async function hashPin(pin, salt) {
  const data = new TextEncoder().encode(`${salt}:${pin}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToBase64(new Uint8Array(digest));
}

export function hasAppLock() {
  try {
    const stored = JSON.parse(localStorage.getItem(LOCK_KEY) || 'null');
    return Boolean(stored?.salt && stored?.hash);
  } catch {
    return false;
  }
}

export async function setAppLock(pin) {
  const salt = bytesToBase64(randomBytes(16));
  const hash = await hashPin(String(pin), salt);
  localStorage.setItem(LOCK_KEY, JSON.stringify({ salt, hash }));
}

export async function verifyAppLock(pin) {
  try {
    const stored = JSON.parse(localStorage.getItem(LOCK_KEY) || 'null');
    if (!stored?.salt || !stored?.hash) return true;
    const hash = await hashPin(String(pin), stored.salt);
    return hash === stored.hash;
  } catch {
    return false;
  }
}

export function clearAppLock() {
  try {
    localStorage.removeItem(LOCK_KEY);
  } catch {
    /* ignore */
  }
}

/* ---------- Biometric / device user verification (WebAuthn, local only) ---------- */

export function hasBiometric() {
  try {
    return Boolean(localStorage.getItem(BIOMETRIC_KEY));
  } catch {
    return false;
  }
}

export function isLockEnabled() {
  return hasAppLock() || hasBiometric();
}

export async function getBiometricStatus() {
  try {
    if (isNativePlatform()) {
      const res = await NativeBiometric.isAvailable();
      return {
        supported: Boolean(res?.available),
        hasBiometric: Boolean(res?.hasBiometric),
        hasCredential: Boolean(res?.hasCredential),
        biometryType: res?.biometryType || 'none',
        reason: res?.reason || (res?.available ? 'Ready to use.' : 'No fingerprint, face unlock, or screen lock found on this phone.'),
        source: 'native',
      };
    }
    if (!window.PublicKeyCredential || !navigator.credentials) {
      return {
        supported: false,
        hasBiometric: false,
        hasCredential: false,
        biometryType: 'none',
        reason: 'This browser does not support biometric unlock. Install the DOCVIEWER Android APK or use a PIN lock.',
        source: 'web',
      };
    }
    if (typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== 'function') {
      return {
        supported: false,
        hasBiometric: false,
        hasCredential: false,
        biometryType: 'none',
        reason: 'This browser does not expose platform biometrics. Use the DOCVIEWER Android APK or a PIN lock.',
        source: 'web',
      };
    }
    const available = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    return {
      supported: Boolean(available),
      hasBiometric: Boolean(available),
      hasCredential: false,
      biometryType: available ? 'biometric' : 'none',
      reason: available
        ? 'Platform biometric unlock is ready.'
        : 'No platform biometric authenticator is available in this browser. Install the DOCVIEWER Android APK or use a PIN lock.',
      source: 'web',
    };
  } catch (error) {
    return {
      supported: false,
      hasBiometric: false,
      hasCredential: false,
      biometryType: 'none',
      reason: error?.message || 'Could not check biometric availability on this device.',
      source: isNativePlatform() ? 'native' : 'web',
    };
  }
}

export async function biometricSupported() {
  const status = await getBiometricStatus();
  return status.supported;
}

export async function registerBiometric() {
  if (!(await biometricSupported())) throw new Error('Biometric authentication is not available on this device.');
  if (isNativePlatform()) {
    const res = await NativeBiometric.authenticate({
      title: 'Enable Biometric Unlock',
      subtitle: 'Verify your identity to protect DOCVIEWER.',
    });
    if (!res?.verified) {
      throw new Error(res?.error || 'Biometric setup was cancelled.');
    }
    localStorage.setItem(BIOMETRIC_KEY, 'native-biometric');
    return true;
  }
  const credential = await navigator.credentials.create({
    publicKey: {
      challenge: randomBytes(32),
      rp: { name: 'DOCVIEWER' },
      user: {
        id: randomBytes(16),
        name: 'docviewer-local',
        displayName: 'DOCVIEWER local lock',
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        residentKey: 'preferred',
      },
      timeout: 60000,
      attestation: 'none',
    },
  });
  if (!credential?.rawId) throw new Error('Biometric setup was cancelled.');
  localStorage.setItem(BIOMETRIC_KEY, bytesToBase64(new Uint8Array(credential.rawId)));
  return true;
}

export async function verifyBiometric() {
  try {
    const raw = localStorage.getItem(BIOMETRIC_KEY);
    if (!raw) return false;
    if (isNativePlatform()) {
      const res = await NativeBiometric.authenticate({
        title: 'Unlock DOCVIEWER',
        subtitle: 'Verify it\u2019s you to open your private library.',
      });
      return Boolean(res?.verified);
    }
    const credential = await navigator.credentials.get({
      publicKey: {
        challenge: randomBytes(32),
        allowCredentials: [{ type: 'public-key', id: base64ToBytes(raw), transports: ['internal'] }],
        userVerification: 'required',
        timeout: 60000,
      },
    });
    return Boolean(credential);
  } catch {
    return false;
  }
}

export function clearBiometric() {
  try {
    localStorage.removeItem(BIOMETRIC_KEY);
  } catch {
    /* ignore */
  }
}
