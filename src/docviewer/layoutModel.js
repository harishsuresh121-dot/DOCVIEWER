// Shared coordinate-based Document Layout Representation (IR) & exact unit normalization
// for DOCVIEWER's strict layout preservation pipeline. Pure JS — safe in Node, Web, and Workers.

// Exact conversion factors:
// 1 inch = 72 PDF points = 1440 DOCX twips = 914400 Office EMUs = 96 CSS pixels.
export const ptToTwips = (pt) => (Number(pt) || 0) * 20;
export const twipsToPt = (twips) => (Number(twips) || 0) / 20;
export const ptToEmu = (pt) => Math.round((Number(pt) || 0) * 12700);
export const emuToPt = (emu) => (Number(emu) || 0) / 12700;
export const ptToPx = (pt) => (Number(pt) || 0) * (96 / 72);
export const pxToPt = (px) => (Number(px) || 0) * (72 / 96);
export const wchToPt = (wch) => Math.max(0, (Number(wch) || 0) * 6.0);
export const ptToWch = (pt) => Math.max(0, (Number(pt) || 0) / 6.0);

/** Multiply two 2D affine matrices [a, b, c, d, e, f] in PDF CTM order (m1 * m2). */
export function multiplyMatrix(m1, m2) {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

/**
 * Convert a PDF image placement CTM [a, b, c, d, e, f] (unit square [0,0]..[1,1])
 * into top-down page coordinates { x, y, drawWidth, drawHeight, rotation }.
 */
export function ctmToTopDownBox(ctm, pageHeightPt) {
  const [a, b, c, d, e, f] = ctm;
  const corners = [
    [e, f],
    [e + a, f + b],
    [e + c, f + d],
    [e + a + c, f + b + d],
  ];
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const angleRad = Math.atan2(b, a);
  const rotation = Math.round(((angleRad * 180) / Math.PI + 360) % 360);
  return {
    x: minX,
    y: Math.max(0, pageHeightPt - maxY),
    drawWidth: Math.max(1, maxX - minX),
    drawHeight: Math.max(1, maxY - minY),
    rotation,
  };
}

/** Create a normalized layout element with exact coordinates in PDF points (top-left origin). */
export function createLayoutElement(props = {}) {
  return {
    id: props.id || '',
    type: props.type || 'text', // 'text' | 'image' | 'table' | 'shape' | 'link'
    page: Math.max(1, Number(props.page) || 1),
    content: props.content ?? '',
    x: Number(props.x) || 0,
    y: Number(props.y) || 0,
    width: Math.max(0, Number(props.width) || 0),
    height: Math.max(0, Number(props.height) || 0),
    fontFamily: props.fontFamily || '',
    fontSize: Number(props.fontSize) || 0,
    fontWeight: props.fontWeight || 'normal',
    fontStyle: props.fontStyle || 'normal',
    color: props.color || '',
    bgColor: props.bgColor || '',
    align: props.align || 'left',
    lineSpacing: Number(props.lineSpacing) || 0,
    charSpacing: Number(props.charSpacing) || 0,
    rotation: Number(props.rotation) || 0,
    padding: props.padding ?? 0,
    margins: props.margins || null,
    zIndex: Number(props.zIndex) || 0,
    imageRef: props.imageRef || null,
    tableRow: props.tableRow ?? null,
    tableCol: props.tableCol ?? null,
    rowSpan: props.rowSpan ?? 1,
    colSpan: props.colSpan ?? 1,
    hyperlink: props.hyperlink || null,
  };
}

/** Return true if two same-page bounding boxes overlap by more than `epsilon` pt on both axes. */
export function boxesOverlap(a, b, epsilon = 1.5) {
  if (a.page !== b.page) return false;
  const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return overlapX > epsilon && overlapY > epsilon;
}

/**
 * Compare expected vs actual layout elements against strict positioning & typography tolerances.
 */
export function compareLayoutElements(expected = [], actual = [], options = {}) {
  const {
    positionTolPt = 1.0,
    fontSizeTolPt = 0.5,
    pageWidthPt = null,
    pageHeightPt = null,
    clipTolPt = 2.0,
  } = options;

  const missing = [];
  const shifted = [];
  const fontSizeDiffs = [];
  const clipped = [];
  const matchedActual = new Set();

  for (const exp of expected) {
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let i = 0; i < actual.length; i++) {
      if (matchedActual.has(i)) continue;
      const act = actual[i];
      if (act.page !== exp.page || act.type !== exp.type) continue;
      if (exp.type === 'text' && String(act.content).trim() !== String(exp.content).trim()) continue;
      const dist = Math.hypot(act.x - exp.x, act.y - exp.y);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) {
      missing.push({ id: exp.id, type: exp.type, page: exp.page, content: exp.content });
      continue;
    }
    matchedActual.add(bestIdx);
    const act = actual[bestIdx];
    const dx = Math.abs(act.x - exp.x);
    const dy = Math.abs(act.y - exp.y);
    if (dx > positionTolPt || dy > positionTolPt) {
      shifted.push({
        id: exp.id,
        type: exp.type,
        page: exp.page,
        content: exp.content,
        expected: { x: exp.x, y: exp.y },
        actual: { x: act.x, y: act.y },
        dx: Number(dx.toFixed(2)),
        dy: Number(dy.toFixed(2)),
      });
    }
    if (exp.fontSize > 0 && act.fontSize > 0) {
      const ds = Math.abs(act.fontSize - exp.fontSize);
      if (ds > fontSizeTolPt) {
        fontSizeDiffs.push({
          id: exp.id,
          page: exp.page,
          content: exp.content,
          expectedSize: exp.fontSize,
          actualSize: act.fontSize,
          delta: Number(ds.toFixed(2)),
        });
      }
    }
  }

  const extra = actual
    .filter((_, idx) => !matchedActual.has(idx))
    .map((el) => ({ id: el.id, type: el.type, page: el.page, content: el.content }));

  // Check clipping against page bounds
  if (pageWidthPt && pageHeightPt) {
    for (const el of actual) {
      if (
        el.x < -clipTolPt ||
        el.y < -clipTolPt ||
        el.x + el.width > pageWidthPt + clipTolPt ||
        el.y + el.height > pageHeightPt + clipTolPt
      ) {
        clipped.push({ id: el.id, type: el.type, page: el.page, content: el.content });
      }
    }
  }

  // Check text-on-text overlaps
  const textActual = actual.filter((el) => el.type === 'text' && el.width > 0 && el.height > 0);
  const overlaps = [];
  for (let i = 0; i < textActual.length; i++) {
    for (let j = i + 1; j < textActual.length; j++) {
      if (boxesOverlap(textActual[i], textActual[j])) {
        overlaps.push({ a: textActual[i].content, b: textActual[j].content, page: textActual[i].page });
      }
    }
  }

  const contentRecall = expected.length ? ((expected.length - missing.length) / expected.length) * 100 : 100;
  const passed = missing.length === 0 && shifted.length === 0 && fontSizeDiffs.length === 0 && overlaps.length === 0 && clipped.length === 0;
  return {
    passed,
    contentRecall: Number(contentRecall.toFixed(2)),
    missing,
    extra,
    shifted,
    fontSizeDiffs,
    clipped,
    overlaps,
  };
}

export const CONVERSION_MODES = [
  { id: 'layout', label: 'Preserve Original Layout (Default)', description: 'Keeps exact positions, tables, fonts, images and page boundaries with editable/searchable content.' },
  { id: 'editable', label: 'Maximum Editability', description: 'Reconstructs natural flowing paragraphs, headings, lists and tables; spacing may reflow slightly.' },
  { id: 'exact', label: 'Exact Font and Layout', description: 'Requires original available permitted fonts and strict layout checks; blocks conversion if missing.' },
];
