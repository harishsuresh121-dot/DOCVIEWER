/**
 * Feedback delivery for DOCVIEWER.
 *
 * Feedback is the only feature that uses the network. Everything else in the
 * app keeps working offline. Messages are inserted into a Supabase table via
 * the REST API with the public anon key. When the device is offline (or the
 * request fails transiently) the message is kept in a small local outbox and
 * retried automatically when connectivity returns.
 *
 * Security note: the anon key is public by design. The `feedback` table must
 * have row level security enabled and allow INSERT only (see
 * `supabase/feedback.sql`). Never put a service_role key in this app.
 */

const ENV = import.meta.env ?? {};

export const APP_VERSION = '1.3.6';
export const MAX_FEEDBACK_LENGTH = 4000;
const OUTBOX_KEY = 'docviewer-feedback-outbox';
const MAX_OUTBOX_ITEMS = 50;
const REQUEST_TIMEOUT_MS = 12000;

const UNCONFIGURED = Object.freeze({ configured: false, url: '', endpoint: '', anonKey: '' });

/** Reject obvious template text so placeholder `.env` values never look live. */
export function isPlaceholderValue(value) {
  const text = String(value ?? '').trim();
  if (!text) return true;
  return /(^|[^a-z])(your|replace|change|example|placeholder|todo)([^a-z]|$)/i.test(text)
    || /YOUR[-_]|REPLACE[-_]?ME|PLACEHOLDER/i.test(text);
}

/**
 * Read the Supabase configuration from Vite env values.
 * Only a project origin is kept; paths, queries and hashes are discarded.
 */
export function readFeedbackConfig(env = ENV) {
  const rawUrl = String(env?.VITE_SUPABASE_URL ?? '').trim();
  const rawKey = String(env?.VITE_SUPABASE_ANON_KEY ?? '').trim();
  if (!rawUrl || !rawKey) return { ...UNCONFIGURED };
  if (rawKey.length < 20 || /\s/.test(rawKey)) return { ...UNCONFIGURED };
  if (isPlaceholderValue(rawUrl) || isPlaceholderValue(rawKey)) return { ...UNCONFIGURED };

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ...UNCONFIGURED };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return { ...UNCONFIGURED };
  if (!parsed.hostname || isPlaceholderValue(parsed.hostname)) return { ...UNCONFIGURED };

  const origin = parsed.origin;
  return {
    configured: true,
    url: origin,
    endpoint: `${origin}/rest/v1/feedback`,
    anonKey: rawKey,
  };
}

export function feedbackConfigured(env = ENV) {
  return readFeedbackConfig(env).configured;
}

export function normalizeFeedbackMessage(value) {
  return String(value ?? '').replace(/\r\n/g, '\n').trim();
}

export function makeFeedbackId() {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID();
  const bytes = new Uint8Array(16);
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') cryptoApi.getRandomValues(bytes);
  else for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function defaultStorage() {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    /* Storage can be blocked; callers treat that as "cannot queue". */
  }
  return null;
}

function resolveStorage(deps) {
  return deps.storage === undefined ? defaultStorage() : deps.storage;
}

function defaultOnline() {
  if (typeof navigator === 'undefined' || typeof navigator.onLine !== 'boolean') return true;
  return navigator.onLine;
}

function defaultPlatform() {
  try {
    if (typeof window !== 'undefined' && typeof window.Capacitor?.getPlatform === 'function') {
      return window.Capacitor.getPlatform();
    }
  } catch {
    /* Fall through to the web label. */
  }
  return 'web';
}

function cleanEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id ?? '').trim();
  const kind = raw.kind === 'feature' ? 'feature' : raw.kind === 'feedback' ? 'feedback' : '';
  const message = normalizeFeedbackMessage(raw.message);
  if (!id || !kind || !message) return null;
  return {
    id: id.slice(0, 64),
    kind,
    message: message.slice(0, MAX_FEEDBACK_LENGTH),
    app_version: String(raw.app_version ?? APP_VERSION).slice(0, 32),
    platform: String(raw.platform ?? 'web').slice(0, 32),
    language: String(raw.language ?? 'en').slice(0, 16),
  };
}

/** Read the locally queued feedback entries (oldest first). */
export function getQueuedFeedback(deps = {}) {
  const storage = resolveStorage(deps);
  if (!storage) return [];
  try {
    const parsed = JSON.parse(storage.getItem(OUTBOX_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.map(cleanEntry).filter(Boolean);
  } catch {
    return [];
  }
}

export function getQueuedFeedbackCount(deps = {}) {
  return getQueuedFeedback(deps).length;
}

function writeOutbox(storage, entries) {
  if (!storage) return false;
  try {
    if (entries.length === 0) storage.removeItem(OUTBOX_KEY);
    else storage.setItem(OUTBOX_KEY, JSON.stringify(entries.slice(-MAX_OUTBOX_ITEMS)));
    return true;
  } catch {
    return false;
  }
}

function enqueueEntry(entry, storage) {
  const current = getQueuedFeedback({ storage });
  if (!current.some((item) => item.id === entry.id)) current.push(entry);
  return writeOutbox(storage, current);
}

/** Build the exact row that is inserted into `public.feedback`. */
export function buildFeedbackEntry(input = {}, deps = {}) {
  const kind = input.kind === 'feature' ? 'feature' : 'feedback';
  const language = String(input.language || 'en').trim().slice(0, 16) || 'en';
  const platform = String(input.platform || deps.platform || defaultPlatform()).trim().slice(0, 32) || 'web';
  const appVersion = String(input.appVersion || APP_VERSION).trim().slice(0, 32) || APP_VERSION;
  const makeId = deps.makeId || makeFeedbackId;
  return cleanEntry({
    id: makeId(),
    kind,
    message: input.message,
    app_version: appVersion,
    platform,
    language,
  });
}

function failureMessage(status) {
  if (status === 404) return 'The feedback table was not found. Run supabase/feedback.sql in your Supabase project.';
  if (status === 401 || status === 403) return 'The feedback service refused the request. Check the Supabase anon key and the insert-only table policy.';
  if (status === 400 || status === 422) return 'The feedback service rejected the message. Please check its length and try again.';
  return `Could not send feedback (HTTP ${status}). Please try again.`;
}

/**
 * Insert one feedback row. Network errors, timeouts, 408, 425, 429 and 5xx
 * responses are marked retryable so the caller can queue the message. A 409
 * means the same UUID was already stored by an earlier attempt, which counts
 * as success and keeps retries idempotent.
 */
export async function insertFeedback(entry, config, deps = {}) {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return { ok: false, retryable: true, message: 'Network unavailable.' };
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutMs = deps.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const response = await fetchImpl(config.endpoint, {
      method: 'POST',
      headers: {
        apikey: config.anonKey,
        Authorization: `Bearer ${config.anonKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        id: entry.id,
        kind: entry.kind,
        message: entry.message,
        app_version: entry.app_version,
        platform: entry.platform,
        language: entry.language,
      }),
      signal: controller?.signal,
    });

    if (response?.ok || response?.status === 409) return { ok: true, status: response.status };
    const status = Number(response?.status) || 0;
    const retryable = status === 0 || status === 408 || status === 425 || status === 429 || status >= 500;
    return { ok: false, retryable, status, message: failureMessage(status) };
  } catch {
    return { ok: false, retryable: true, message: 'Network unavailable.' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Send a feedback message.
 *
 * Returns one of:
 *   { status: 'sent' }         stored in Supabase now
 *   { status: 'queued', pending } saved locally; will retry when online
 *   { status: 'unconfigured' } Supabase URL/key missing or still placeholders
 *   { status: 'empty' | 'too_long', max? }
 *   { status: 'failed', message } rejected or could not be saved locally
 */
export async function submitFeedback(input = {}, deps = {}) {
  const message = normalizeFeedbackMessage(input.message);
  if (!message) return { status: 'empty' };
  if (message.length > MAX_FEEDBACK_LENGTH) return { status: 'too_long', max: MAX_FEEDBACK_LENGTH };

  const config = deps.config || readFeedbackConfig();
  if (!config.configured) return { status: 'unconfigured' };

  const storage = resolveStorage(deps);
  const entry = buildFeedbackEntry({ ...input, message }, deps);
  if (!entry) return { status: 'empty' };

  const online = deps.online === undefined ? defaultOnline() : Boolean(deps.online);
  if (!online) {
    if (!enqueueEntry(entry, storage)) {
      return { status: 'failed', message: 'Could not save your feedback on this device. Please try again.' };
    }
    return { status: 'queued', pending: getQueuedFeedbackCount({ storage }), offline: true };
  }

  const result = await insertFeedback(entry, config, deps);
  if (result.ok) return { status: 'sent', id: entry.id };

  if (result.retryable) {
    if (!enqueueEntry(entry, storage)) {
      return { status: 'failed', message: 'Could not reach the feedback service or save your message. Please try again.' };
    }
    return { status: 'queued', pending: getQueuedFeedbackCount({ storage }), offline: false, reason: result.message };
  }

  return { status: 'failed', message: result.message };
}

/**
 * Try to send queued messages. Safe to call on startup and on every `online`
 * event: successful rows are removed, retryable failures stay queued, and
 * permanent failures (for example a missing table) stay queued for after the
 * configuration is fixed.
 */
export async function flushFeedbackOutbox(deps = {}) {
  const config = deps.config || readFeedbackConfig();
  const storage = resolveStorage(deps);
  const queued = getQueuedFeedback({ storage });
  if (!config.configured) return { sent: 0, remaining: queued.length, failed: 0, configured: false };
  if (queued.length === 0) return { sent: 0, remaining: 0, failed: 0, configured: true };

  const online = deps.online === undefined ? defaultOnline() : Boolean(deps.online);
  if (!online) return { sent: 0, remaining: queued.length, failed: 0, configured: true, offline: true };

  let sent = 0;
  let failed = 0;
  const remaining = [];
  for (const entry of queued) {
    const result = await insertFeedback(entry, config, deps);
    if (result.ok) {
      sent += 1;
    } else {
      remaining.push(entry);
      if (!result.retryable) failed += 1;
    }
  }
  writeOutbox(storage, remaining);
  return { sent, remaining: remaining.length, failed, configured: true };
}
