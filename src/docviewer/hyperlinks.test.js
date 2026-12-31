import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as XLSX from 'xlsx';
import {
  detectPlainTextLinks,
  isMisleadingLink,
  normalizeSafeUrl,
  parseSafeExcelHyperlinkFormula,
} from './hyperlinks.js';
import { buildSheetModel } from './sheetModel.js';

test('normalizeSafeUrl allows safe schemes and classifies target applications accurately', () => {
  const cases = [
    ['https://youtu.be/dQw4w9WgXcQ', 'youtube'],
    ['https://www.instagram.com/docviewer', 'instagram'],
    ['https://wa.me/919876543210', 'whatsapp'],
    ['https://t.me/docviewer', 'telegram'],
    ['https://facebook.com/page', 'facebook'],
    ['https://linkedin.com/in/user', 'linkedin'],
    ['https://maps.app.goo.gl/xyz123', 'maps'],
    ['https://drive.google.com/file/d/abc', 'drive'],
    ['https://meet.google.com/abc-defg-hij', 'meet'],
    ['https://zoom.us/j/123456', 'zoom'],
    ['https://github.com/harishsuresh121-dot/DOCVIEWER', 'github'],
    ['mailto:user@example.com', 'email'],
    ['tel:+919876543210', 'phone'],
    ['sms:+919876543210', 'sms'],
    ['www.example.com/docs', 'web'],
    ['example.com/page?a=1&b=2', 'web'],
  ];
  for (const [input, expectedApp] of cases) {
    const res = normalizeSafeUrl(input);
    assert.equal(res.ok, true, `Expected valid URL for ${input}`);
    assert.equal(res.app.id, expectedApp, `Expected ${expectedApp} for ${input}, got ${res.app.id}`);
  }
});

test('normalizeSafeUrl blocks unsafe and unsupported schemes strictly', () => {
  for (const bad of [
    'javascript:alert(1)',
    'JAVASCRIPT:void(0)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'blob:https://example.com/123',
    'vbscript:msgbox(1)',
    'intent://scan/#Intent;scheme=zxing;end',
    'ftp://example.com/file',
  ]) {
    const res = normalizeSafeUrl(bad);
    assert.equal(res.ok, false, `Must block unsafe scheme: ${bad}`);
  }
});

test('normalizeSafeUrl flags embedded credentials and isMisleadingLink catches spoofed text', () => {
  const cred = normalizeSafeUrl('https://bank.com:pass@evil.test/login');
  assert.equal(cred.ok, true);
  assert.equal(cred.suspicious, true);
  assert.equal(isMisleadingLink('https://paypal.com', 'https://evil.test/login'), true);
  assert.equal(isMisleadingLink('https://docs.google.com', 'https://docs.google.com/document/d/1'), false);
  assert.equal(isMisleadingLink('Click here for report', 'https://example.com/report'), false);
});

test('detectPlainTextLinks finds real links and ignores numbers / account IDs', () => {
  const sample = 'Amount ₹1,25,000.50 Account 9876543210 Version 1.6.0 Visit https://example.com/test, email help@example.com or call tel:+919876543210.';
  const links = detectPlainTextLinks(sample).filter((p) => p.type === 'link');
  assert.deepEqual(
    links.map((l) => l.url),
    ['https://example.com/test', 'mailto:help@example.com', 'tel:+919876543210'],
  );
});

test('Excel hyperlinks parse cell.l.Target, safe HYPERLINK formulas, and internal sheet jumps', () => {
  assert.deepEqual(
    parseSafeExcelHyperlinkFormula('=HYPERLINK("https://github.com/test","GitHub")')?.url,
    'https://github.com/test',
  );
  assert.equal(parseSafeExcelHyperlinkFormula('=HYPERLINK("javascript:alert(1)","bad")'), null);
  assert.equal(parseSafeExcelHyperlinkFormula('=SUM(A1:A10)'), null);

  const ws = XLSX.utils.aoa_to_sheet([
    ['GitHub', 'Internal', 'Plain'],
  ]);
  ws.A1.l = { Target: 'https://github.com/harishsuresh121-dot/DOCVIEWER' };
  ws.B1.f = '=HYPERLINK("#\'Summary\'!A1","Go Summary")';
  ws.C1.v = 'https://wa.me/919876543210';
  ws.C1.w = 'https://wa.me/919876543210';

  const model = buildSheetModel(ws, XLSX);
  assert.equal(model.links.get('0:0')?.url, 'https://github.com/harishsuresh121-dot/DOCVIEWER');
  assert.equal(model.links.get('0:1')?.internal, true);
  assert.equal(model.links.get('0:1')?.sheetName, 'Summary');
  assert.equal(model.links.get('0:2')?.app.id, 'whatsapp');
});

test('ExternalLinkPlugin.java enforces strict allowlist and safe Android intents', () => {
  const java = fs.readFileSync('android/app/src/main/java/com/docviewer/app/ExternalLinkPlugin.java', 'utf8');
  assert.match(java, /ACTION_DIAL/);
  assert.match(java, /ACTION_SENDTO/);
  assert.match(java, /ACTION_VIEW/);
  assert.match(java, /CATEGORY_BROWSABLE/);
  assert.match(java, /ActivityNotFoundException/);
  assert.doesNotMatch(java, /ACTION_CALL/);

  const mainJava = fs.readFileSync('android/app/src/main/java/com/docviewer/app/MainActivity.java', 'utf8');
  assert.match(mainJava, /registerPlugin\(ExternalLinkPlugin\.class\)/);
});
