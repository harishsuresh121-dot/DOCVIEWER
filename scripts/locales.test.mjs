import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
const root = new URL('../src/docviewer/locales/', import.meta.url);
const en = JSON.parse(readFileSync(new URL('en.json', root), 'utf8'));
const codes = ['en', 'ta'];
const placeholders = s => (s.match(/\{\w+\}/g) || []).sort();
test('English and Tamil UI language catalogs are bundled', () => {
  const files = readdirSync(root).filter(f => f.endsWith('.json'));
  for (const c of codes) assert.ok(files.includes(c + '.json'), `Missing ${c}.json`);
});
for (const code of codes) test(code + ': complete keys, nonempty strings and matching placeholders', () => {
  const locale = JSON.parse(readFileSync(new URL(code + '.json', root), 'utf8'));
  assert.deepEqual(Object.keys(locale).sort(), Object.keys(en).sort());
  for (const [key, source] of Object.entries(en)) {
    assert.equal(typeof locale[key], 'string', key);
    assert.ok(locale[key].trim(), key);
    assert.deepEqual(placeholders(locale[key]), placeholders(source), key);
    assert.ok(!/\{W\d+\}/.test(locale[key]), key + ': untranslated brand marker');
  }
});
