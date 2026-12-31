import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONVERSION_MODES,
  boxesOverlap,
  compareLayoutElements,
  createLayoutElement,
  ctmToTopDownBox,
  emuToPt,
  multiplyMatrix,
  ptToEmu,
  ptToPx,
  ptToTwips,
  pxToPt,
  twipsToPt,
} from './layoutModel.js';

test('exact unit conversions round-trip between pt, twips, EMUs, and CSS px', () => {
  assert.equal(twipsToPt(ptToTwips(72)), 72);
  assert.equal(emuToPt(ptToEmu(960)), 960);
  assert.equal(pxToPt(ptToPx(12)), 12);
  assert.equal(ptToTwips(11), 220);
  assert.equal(ptToEmu(1), 12700);
});

test('ctmToTopDownBox extracts exact top-down page coordinates from PDF CTM', () => {
  // Identity * scale(120, 60) * translate(50, 700) on an A4 page (841.89 pt tall)
  const ctm = multiplyMatrix([1, 0, 0, 1, 50, 700], [120, 0, 0, 60, 0, 0]);
  const box = ctmToTopDownBox(ctm, 841.89);
  assert.equal(box.x, 50);
  assert.ok(Math.abs(box.y - (841.89 - 760)) < 0.01);
  assert.equal(box.drawWidth, 120);
  assert.equal(box.drawHeight, 60);
  assert.equal(box.rotation, 0);
});

test('compareLayoutElements enforces 1pt position, 0.5pt font size, overlap & clipping checks', () => {
  const expected = [
    createLayoutElement({ id: 'h1', type: 'text', page: 1, content: 'Heading', x: 200, y: 40, width: 120, height: 20, fontSize: 20 }),
    createLayoutElement({ id: 'd1', type: 'text', page: 1, content: 'Date', x: 480, y: 40, width: 60, height: 12, fontSize: 11 }),
  ];
  const exact = [
    createLayoutElement({ id: 'h1', type: 'text', page: 1, content: 'Heading', x: 200.4, y: 40.3, width: 120, height: 20, fontSize: 20.2 }),
    createLayoutElement({ id: 'd1', type: 'text', page: 1, content: 'Date', x: 480, y: 40, width: 60, height: 12, fontSize: 11 }),
  ];
  const ok = compareLayoutElements(expected, exact, { pageWidthPt: 595.28, pageHeightPt: 841.89 });
  assert.equal(ok.passed, true);
  assert.equal(ok.contentRecall, 100);

  const bad = [
    createLayoutElement({ id: 'h1', type: 'text', page: 1, content: 'Heading', x: 215, y: 40, width: 120, height: 20, fontSize: 18 }),
    createLayoutElement({ id: 'd1', type: 'text', page: 1, content: 'Date', x: 220, y: 42, width: 60, height: 12, fontSize: 11 }),
  ];
  const fail = compareLayoutElements(expected, bad, { pageWidthPt: 595.28, pageHeightPt: 841.89 });
  assert.equal(fail.passed, false);
  assert.equal(fail.shifted.length, 2);
  assert.equal(fail.fontSizeDiffs.length, 1);
  assert.equal(fail.overlaps.length, 1);
  assert.equal(boxesOverlap(bad[0], bad[1]), true);
});

test('Preserve Original Layout is the default conversion mode', () => {
  assert.equal(CONVERSION_MODES[0].id, 'layout');
  assert.match(CONVERSION_MODES[0].label, /Default/i);
});
