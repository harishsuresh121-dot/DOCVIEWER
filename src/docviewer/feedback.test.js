import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_FEEDBACK_LENGTH,
  buildFeedbackEntry,
  flushFeedbackOutbox,
  getQueuedFeedback,
  getQueuedFeedbackCount,
  isPlaceholderValue,
  readFeedbackConfig,
  submitFeedback,
} from './feedback.js';

const VALID_KEY = 'sb_publishable_abcdefghijklmnopqrstuvwxyz012345';
const config = readFeedbackConfig({
  VITE_SUPABASE_URL: 'https://demo-project.supabase.co/',
  VITE_SUPABASE_ANON_KEY: VALID_KEY,
});
const ENTRY_ID = '11111111-1111-4111-8111-111111111111';
const uuid = (value) => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value ?? '');

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    dump: () => Object.fromEntries(map),
  };
}

function failingStorage() {
  return {
    getItem: () => null,
    setItem: () => { throw new Error('quota'); },
    removeItem: () => {},
  };
}

const okFetch = (calls = [], status = 201) => async (url, init) => {
  calls.push({ url, init });
  return { ok: status >= 200 && status < 300, status };
};

test('feedback config is disabled until real Supabase values are supplied', () => {
  assert.equal(readFeedbackConfig({}).configured, false);
  assert.equal(readFeedbackConfig({ VITE_SUPABASE_URL: 'https://demo.supabase.co' }).configured, false);
  assert.equal(readFeedbackConfig({ VITE_SUPABASE_ANON_KEY: VALID_KEY }).configured, false);
  assert.equal(readFeedbackConfig({
    VITE_SUPABASE_URL: 'https://YOUR-PROJECT-REF.supabase.co',
    VITE_SUPABASE_ANON_KEY: 'YOUR-ANON-PUBLIC-KEY',
  }).configured, false);
  assert.equal(readFeedbackConfig({
    VITE_SUPABASE_URL: 'https://demo.supabase.co',
    VITE_SUPABASE_ANON_KEY: 'short',
  }).configured, false);
  assert.equal(readFeedbackConfig({
    VITE_SUPABASE_URL: 'not a url',
    VITE_SUPABASE_ANON_KEY: VALID_KEY,
  }).configured, false);
  assert.equal(isPlaceholderValue('https://your-project.supabase.co'), true);
  assert.equal(isPlaceholderValue('https://demo.supabase.co'), false);
});

test('feedback config keeps only the project origin and REST endpoint', () => {
  assert.deepEqual(config, {
    configured: true,
    url: 'https://demo-project.supabase.co',
    endpoint: 'https://demo-project.supabase.co/rest/v1/feedback',
    anonKey: VALID_KEY,
  });
  const custom = readFeedbackConfig({
    VITE_SUPABASE_URL: 'http://127.0.0.1:54321/some/path?x=1#hash',
    VITE_SUPABASE_ANON_KEY: VALID_KEY,
  });
  assert.equal(custom.endpoint, 'http://127.0.0.1:54321/rest/v1/feedback');
});

test('placeholder env files are treated as not configured', async () => {
  const storage = memoryStorage();
  const result = await submitFeedback(
    { message: 'Hello' },
    { config: readFeedbackConfig({ VITE_SUPABASE_URL: 'https://YOUR-PROJECT-REF.supabase.co', VITE_SUPABASE_ANON_KEY: 'YOUR-ANON-PUBLIC-KEY' }), storage, online: false },
  );
  assert.equal(result.status, 'unconfigured');
  assert.equal(storage.dump()['docviewer-feedback-outbox'], undefined);
});

test('empty and over-long messages are rejected before anything is queued or sent', async () => {
  let called = false;
  const fetchImpl = async () => { called = true; return { ok: true, status: 201 }; };
  const empty = await submitFeedback({ message: '  \n ' }, { config, storage: memoryStorage(), online: true, fetchImpl });
  assert.equal(empty.status, 'empty');
  const long = await submitFeedback({ message: 'x'.repeat(MAX_FEEDBACK_LENGTH + 1) }, { config, storage: memoryStorage(), online: true, fetchImpl });
  assert.equal(long.status, 'too_long');
  assert.equal(long.max, MAX_FEEDBACK_LENGTH);
  assert.equal(called, false);
});

test('offline feedback is queued locally and nothing is sent yet', async () => {
  const storage = memoryStorage();
  let called = false;
  const fetchImpl = async () => { called = true; return { ok: true, status: 201 }; };
  const result = await submitFeedback(
    { kind: 'feedback', message: '  Hello\r\nDOCVIEWER  ', language: 'hi', platform: 'android', appVersion: '1.3.6' },
    { config, storage, online: false, fetchImpl },
  );
  assert.equal(result.status, 'queued');
  assert.equal(result.pending, 1);
  assert.equal(result.offline, true);
  assert.equal(called, false);
  const queued = getQueuedFeedback({ storage });
  assert.equal(queued.length, 1);
  assert.equal(queued[0].kind, 'feedback');
  assert.equal(queued[0].message, 'Hello\nDOCVIEWER');
  assert.equal(queued[0].language, 'hi');
  assert.equal(queued[0].platform, 'android');
  assert.equal(queued[0].app_version, '1.3.6');
  assert.ok(uuid(queued[0].id));
});

test('online feedback posts the expected row and headers to Supabase REST', async () => {
  const storage = memoryStorage();
  const calls = [];
  const result = await submitFeedback(
    { kind: 'feedback', message: '  Great app  ', language: 'en', platform: 'web', appVersion: '1.3.6' },
    { config, storage, online: true, fetchImpl: okFetch(calls), makeId: () => ENTRY_ID },
  );
  assert.equal(result.status, 'sent');
  assert.equal(result.id, ENTRY_ID);
  assert.equal(getQueuedFeedbackCount({ storage }), 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://demo-project.supabase.co/rest/v1/feedback');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.apikey, VALID_KEY);
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${VALID_KEY}`);
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json');
  assert.equal(calls[0].init.headers.Prefer, 'return=minimal');
  assert.ok(calls[0].init.signal, 'request has an abort signal');
  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual(body, {
    id: ENTRY_ID,
    kind: 'feedback',
    message: 'Great app',
    app_version: '1.3.6',
    platform: 'web',
    language: 'en',
  });
  assert.equal('created_at' in body, false, 'created_at is set by the database');
});

test('feature requests use the feature kind', async () => {
  const calls = [];
  const result = await submitFeedback(
    { kind: 'feature', message: 'Please add OCR', language: 'ta' },
    { config, storage: memoryStorage(), online: true, fetchImpl: okFetch(calls), makeId: () => ENTRY_ID },
  );
  assert.equal(result.status, 'sent');
  assert.equal(JSON.parse(calls[0].init.body).kind, 'feature');
});

test('a server error queues the message, and flushing later sends and clears it', async () => {
  const storage = memoryStorage();
  const first = await submitFeedback(
    { message: 'Offline-ish feedback', language: 'en' },
    { config, storage, online: true, fetchImpl: async () => ({ ok: false, status: 503 }), makeId: () => ENTRY_ID },
  );
  assert.equal(first.status, 'queued');
  assert.equal(first.pending, 1);
  assert.equal(first.offline, false);
  assert.equal(getQueuedFeedback({ storage })[0].id, ENTRY_ID);

  const calls = [];
  const flushed = await flushFeedbackOutbox({ config, storage, online: true, fetchImpl: okFetch(calls), makeId: () => 'unused' });
  assert.deepEqual(flushed, { sent: 1, remaining: 0, failed: 0, configured: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, config.endpoint);
  assert.equal(JSON.parse(calls[0].init.body).id, ENTRY_ID);
  assert.equal(JSON.parse(calls[0].init.body).message, 'Offline-ish feedback');
  assert.equal(getQueuedFeedbackCount({ storage }), 0);
  assert.equal(storage.getItem('docviewer-feedback-outbox'), null);
});

test('a thrown network error queues the message, and duplicate 409 is treated as delivered', async () => {
  const storage = memoryStorage();
  const queued = await submitFeedback(
    { message: 'Network dropped' },
    { config, storage, online: true, fetchImpl: async () => { throw new Error('ECONNRESET'); }, makeId: () => ENTRY_ID },
  );
  assert.equal(queued.status, 'queued');
  assert.equal(queued.pending, 1);

  const retried = await flushFeedbackOutbox({ config, storage, online: true, fetchImpl: async () => ({ ok: false, status: 409 }) });
  assert.equal(retried.sent, 1);
  assert.equal(retried.remaining, 0);
  assert.equal(getQueuedFeedbackCount({ storage }), 0);
});

test('flushing while offline keeps queued feedback and makes no request', async () => {
  const storage = memoryStorage();
  await submitFeedback({ message: 'Wait for Wi-Fi' }, { config, storage, online: false, makeId: () => ENTRY_ID });
  let called = false;
  const result = await flushFeedbackOutbox({ config, storage, online: false, fetchImpl: async () => { called = true; return { ok: true, status: 201 }; } });
  assert.equal(result.sent, 0);
  assert.equal(result.remaining, 1);
  assert.equal(result.offline, true);
  assert.equal(called, false);
  assert.equal(getQueuedFeedbackCount({ storage }), 1);
});

test('permanent API errors are reported and not queued', async () => {
  const storage = memoryStorage();
  const forbidden = await submitFeedback(
    { message: 'Rejected' },
    { config, storage, online: true, fetchImpl: async () => ({ ok: false, status: 403 }) },
  );
  assert.equal(forbidden.status, 'failed');
  assert.match(forbidden.message, /refused the request/i);
  assert.match(forbidden.message, /insert-only table policy/i);
  assert.equal(getQueuedFeedbackCount({ storage }), 0);

  const missing = await submitFeedback(
    { message: 'Rejected' },
    { config, storage, online: true, fetchImpl: async () => ({ ok: false, status: 404 }) },
  );
  assert.equal(missing.status, 'failed');
  assert.match(missing.message, /supabase\/feedback\.sql/);
  assert.equal(getQueuedFeedbackCount({ storage }), 0);

  const bad = await submitFeedback(
    { message: 'Rejected' },
    { config, storage, online: true, fetchImpl: async () => ({ ok: false, status: 400 }) },
  );
  assert.equal(bad.status, 'failed');
  assert.match(bad.message, /rejected the message/i);
});

test('a queued message that hits a permanent error stays for after the setup is fixed', async () => {
  const storage = memoryStorage();
  await submitFeedback({ message: 'Needs SQL fix' }, { config, storage, online: false, makeId: () => ENTRY_ID });
  const result = await flushFeedbackOutbox({
    config,
    storage,
    online: true,
    fetchImpl: async () => ({ ok: false, status: 401 }),
  });
  assert.equal(result.sent, 0);
  assert.equal(result.failed, 1);
  assert.equal(result.remaining, 1);
  assert.equal(getQueuedFeedback({ storage })[0].message, 'Needs SQL fix');
});

test('queued feedback cannot be claimed as saved when local storage fails', async () => {
  const onlineFailure = await submitFeedback(
    { message: 'No storage' },
    { config, storage: failingStorage(), online: true, fetchImpl: async () => { throw new Error('offline'); } },
  );
  assert.equal(onlineFailure.status, 'failed');
  assert.match(onlineFailure.message, /Could not reach the feedback service or save/i);

  const offlineFailure = await submitFeedback(
    { message: 'No storage' },
    { config, storage: failingStorage(), online: false },
  );
  assert.equal(offlineFailure.status, 'failed');
  assert.match(offlineFailure.message, /Could not save your feedback on this device/i);
});

test('a corrupt or oversized outbox is handled defensively and capped', async () => {
  const storage = memoryStorage();
  storage.setItem('docviewer-feedback-outbox', '{not json');
  assert.deepEqual(getQueuedFeedback({ storage }), []);

  storage.setItem('docviewer-feedback-outbox', JSON.stringify([
    null,
    { nope: true },
    { id: 'ok', kind: 'feedback', message: '  valid  ' },
    { id: 'bad-kind', kind: 'other', message: 'skip' },
  ]));
  const sanitized = getQueuedFeedback({ storage });
  assert.equal(sanitized.length, 1);
  assert.equal(sanitized[0].message, 'valid');

  const many = memoryStorage();
  for (let i = 0; i < 55; i += 1) {
    await submitFeedback({ message: `msg-${i}` }, { config, storage: many, online: false });
  }
  const capped = getQueuedFeedback({ storage: many });
  assert.equal(capped.length, 50);
  assert.equal(capped[0].message, 'msg-5');
  assert.equal(capped[49].message, 'msg-54');
});

test('buildFeedbackEntry produces a valid UUID and clamps metadata fields', () => {
  const entry = buildFeedbackEntry({
    kind: 'unknown',
    message: '  hi  ',
    platform: 'p'.repeat(80),
    language: 'l'.repeat(80),
    appVersion: 'v'.repeat(80),
  });
  assert.ok(uuid(entry.id));
  assert.equal(entry.kind, 'feedback');
  assert.equal(entry.message, 'hi');
  assert.equal(entry.platform.length, 32);
  assert.equal(entry.language.length, 16);
  assert.equal(entry.app_version.length, 32);
});
