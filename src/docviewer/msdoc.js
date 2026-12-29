// Browser-side legacy MS-DOC (.doc) parsing/rendering via @file-viewer/doc.
// Keeps external links and remote resources blocked so previews stay offline.
import { mountMsDoc, parseMsDoc, renderMsDoc } from '@file-viewer/doc';

const visibleText = (html) => String(html || '')
  .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
  .replace(/<[^>]*>/g, ' ')
  .replace(/&(?:nbsp|#160);/gi, ' ')
  .replace(/&(?:amp|lt|gt|quot|apos|#39);/gi, 'x')
  .replace(/\s+/g, ' ')
  .trim();

export async function renderLegacyDocHtml(blob) {
  const data = await blob.arrayBuffer();
  const parsed = parseMsDoc(data);
  const rendered = renderMsDoc(parsed, {
    externalLinkPolicy: 'block',
    externalResourcePolicy: 'block',
  });
  const html = String(rendered?.html || '');
  if (!visibleText(html) && !/<img\b/i.test(html) && !/<svg\b/i.test(html)) {
    throw new Error('No readable document content.');
  }
  return rendered;
}

// Desktop margins from legacy Word files do not fit a phone-width card.
// Negative values would clip text past the edge, and huge left indents leave
// only a sliver for content. Clamp only when the remaining width is unusable
// so normal documents keep their original indentation.
export function clampLegacyMargins({ marginLeft = 0, marginRight = 0, contentWidth }) {
  const width = Math.max(0, Number(contentWidth) || 0);
  const left = Number(marginLeft) || 0;
  const right = Number(marginRight) || 0;
  const nextRight = right < 0 ? 0 : right;
  let nextLeft = left < 0 ? 0 : left;
  if (width > 0 && nextLeft > width * 0.6) nextLeft = Math.round(width * 0.4);
  return { marginLeft: nextLeft, marginRight: nextRight };
}

function normalizeLegacyMargins(root) {
  const view = root.ownerDocument.defaultView;
  const style = view?.getComputedStyle(root);
  const contentWidth = root.clientWidth - parseFloat(style?.paddingLeft || '0') - parseFloat(style?.paddingRight || '0');
  if (!(contentWidth > 0)) return false;
  for (const el of root.querySelectorAll('.msdoc-paragraph')) {
    if (el.closest('table')) continue;
    if (el.dataset.dvMl === undefined && el.dataset.dvMr === undefined) {
      if (!el.style.marginLeft && !el.style.marginRight) continue;
      el.dataset.dvMl = el.style.marginLeft ? String(parseFloat(el.style.marginLeft) || 0) : '';
      el.dataset.dvMr = el.style.marginRight ? String(parseFloat(el.style.marginRight) || 0) : '';
    }
    const next = clampLegacyMargins({
      marginLeft: el.dataset.dvMl ? parseFloat(el.dataset.dvMl) : 0,
      marginRight: el.dataset.dvMr ? parseFloat(el.dataset.dvMr) : 0,
      contentWidth,
    });
    if (el.dataset.dvMl) el.style.marginLeft = `${next.marginLeft}px`;
    if (el.dataset.dvMr) el.style.marginRight = `${next.marginRight}px`;
  }
  return true;
}

function observeLegacyMargins(root) {
  if (!normalizeLegacyMargins(root) || typeof ResizeObserver === 'undefined') {
    const view = root.ownerDocument.defaultView;
    if (view) view.requestAnimationFrame(() => normalizeLegacyMargins(root));
    return;
  }
  const view = root.ownerDocument.defaultView;
  let frame = 0;
  const observer = new ResizeObserver(() => {
    if (!root.isConnected) { observer.disconnect(); return; }
    if (frame) return;
    frame = (view?.requestAnimationFrame || setTimeout)(() => {
      frame = 0;
      normalizeLegacyMargins(root);
    });
  });
  observer.observe(root);
}

// Mounts the sanitized document and gives each wide top-level table its own
// horizontal scroll area so the page itself never scrolls sideways on phones.
export function mountLegacyDoc(target, rendered) {
  mountMsDoc(target, rendered);
  const doc = target.ownerDocument;
  const root = target.querySelector('.msdoc-root');
  if (!root) return root;
  observeLegacyMargins(root);
  for (const table of root.querySelectorAll('table')) {
    if (table.parentElement?.closest('table')) continue;
    const scroller = doc.createElement('div');
    scroller.className = 'msdoc-table-scroll';
    scroller.tabIndex = 0;
    table.replaceWith(scroller);
    scroller.append(table);
  }
  return root;
}
