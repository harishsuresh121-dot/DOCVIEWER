import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  createIntentDeduper,
  detectExtensionFromSignature,
  resolveIncomingFileName,
} from './incomingFiles.js';

test('detectExtensionFromSignature handles magic bytes, wrong MIME, and missing extensions', () => {
  assert.equal(detectExtensionFromSignature('255044462d312e37', 'ScanDoc', 'application/octet-stream'), 'pdf');
  assert.equal(detectExtensionFromSignature('89504e470d0a1a0a', 'photo', 'application/octet-stream'), 'png');
  assert.equal(detectExtensionFromSignature('ffd8ffe000104a46', 'image.bin', 'application/octet-stream'), 'jpg');
  assert.equal(detectExtensionFromSignature('4749463839610100', 'anim', ''), 'gif');
  assert.equal(detectExtensionFromSignature('424d360000000000', 'bitmap', ''), 'bmp');
  assert.equal(detectExtensionFromSignature('524946460000000057454250', 'pic', ''), 'webp');
  assert.equal(detectExtensionFromSignature('7b5c727466315c61', 'note', ''), 'rtf');
  assert.equal(detectExtensionFromSignature('504b030414000600', 'report.docx', 'application/octet-stream'), 'docx');
  assert.equal(detectExtensionFromSignature('504b030414000600', 'sheet.xlsx', 'application/octet-stream'), 'xlsx');
  assert.equal(detectExtensionFromSignature('504b030414000600', 'deck.pptx', 'application/octet-stream'), 'pptx');
  assert.equal(detectExtensionFromSignature('d0cf11e0a1b11ae1', 'old.doc', 'application/octet-stream'), 'doc');
});

test('resolveIncomingFileName preserves Tamil Unicode filenames and rejects unsupported formats', () => {
  const tam = resolveIncomingFileName('வணக்கம்_ஆவணம்.pdf', '255044462d', 'application/pdf');
  assert.equal(tam.name, 'வணக்கம்_ஆவணம்.pdf');
  assert.equal(tam.ext, 'pdf');
  assert.equal(tam.supported, true);

  const missingExt = resolveIncomingFileName('Attachment_01', '255044462d', 'application/octet-stream');
  assert.equal(missingExt.name, 'Attachment_01.pdf');
  assert.equal(missingExt.supported, true);

  const badMime = resolveIncomingFileName('invoice.pdf', '255044462d', 'text/plain');
  assert.equal(badMime.ext, 'pdf');
  assert.equal(badMime.mime, 'application/pdf');
  assert.equal(badMime.supported, true);

  const unsupportedOdt = resolveIncomingFileName('notes.odt', '504b0304', 'application/vnd.oasis.opendocument.text');
  assert.equal(unsupportedOdt.supported, false);

  const unsupportedExe = resolveIncomingFileName('setup.exe', '4d5a9000', 'application/octet-stream');
  assert.equal(unsupportedExe.supported, false);
});

test('createIntentDeduper prevents duplicate intent delivery', () => {
  const allow = createIntentDeduper(4);
  assert.equal(allow({ fingerprint: 'VIEW|content://a|1' }), true);
  assert.equal(allow({ fingerprint: 'VIEW|content://a|1' }), false);
  assert.equal(allow({ fingerprint: 'VIEW|content://b|2' }), true);
});

test('AndroidManifest.xml registers scoped VIEW/SEND/SEND_MULTIPLE without */* or broad storage permissions', () => {
  const xml = fs.readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  assert.match(xml, /android\.intent\.action\.VIEW/);
  assert.match(xml, /android\.intent\.action\.SEND/);
  assert.match(xml, /android\.intent\.action\.SEND_MULTIPLE/);
  assert.match(xml, /android:launchMode="singleTask"/);
  assert.match(xml, /android:exported="true"/);
  assert.match(xml, /application\/pdf/);
  assert.match(xml, /application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document/);
  assert.match(xml, /application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet/);
  assert.match(xml, /application\/vnd\.openxmlformats-officedocument\.presentationml\.presentation/);
  assert.match(xml, /text\/plain/);
  assert.match(xml, /image\/jpeg/);
  assert.doesNotMatch(xml, /mimeType="\*\/\*"/);
  assert.doesNotMatch(xml, /MANAGE_EXTERNAL_STORAGE/);
  assert.doesNotMatch(xml, /READ_EXTERNAL_STORAGE/);
  assert.doesNotMatch(xml, /android\.permission\.INTERNET/);
});

test('iOS Info.plist registers CFBundleDocumentTypes with Alternate Viewer role', () => {
  const plist = fs.readFileSync('ios/App/App/Info.plist', 'utf8');
  assert.match(plist, /<key>CFBundleDocumentTypes<\/key>/);
  assert.match(plist, /<string>com\.adobe\.pdf<\/string>/);
  assert.match(plist, /<string>org\.openxmlformats\.wordprocessingml\.document<\/string>/);
  assert.match(plist, /<string>org\.openxmlformats\.spreadsheetml\.sheet<\/string>/);
  assert.match(plist, /<string>org\.openxmlformats\.presentationml\.presentation<\/string>/);
  assert.match(plist, /<string>Alternate<\/string>/);
  assert.match(plist, /<string>Viewer<\/string>/);
});
