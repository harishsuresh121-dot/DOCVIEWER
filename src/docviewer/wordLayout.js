import JSZip from 'jszip';

/** Convert Open XML twips to PDF points (1 inch = 1440 twips = 72 pt). */
export const twipsToPt = (twips) => (Number(twips) || 0) / 20;

/** Convert Open XML twips to CSS pixels at 96 DPI (1 inch = 1440 twips = 96 px). */
export const twipsToPx = (twips) => ((Number(twips) || 0) / 1440) * 96;

/**
 * Parse exact Word section page dimensions and margins from word/document.xml.
 * Preserves A4, A3, Letter, Legal, custom sizes, portrait/landscape, and margins.
 */
export function extractDocxPageSpecs(xmlString) {
  if (!xmlString || typeof DOMParser === 'undefined') return [];
  const doc = new DOMParser().parseFromString(xmlString, 'application/xml');
  const body = doc.getElementsByTagNameNS('*', 'body')[0];
  if (!body) return [];
  const ns = body.namespaceURI;
  const specs = [];

  const readSect = (sectPr) => {
    const pgSz = sectPr.getElementsByTagNameNS(ns, 'pgSz')[0];
    const pgMar = sectPr.getElementsByTagNameNS(ns, 'pgMar')[0];
    const cols = sectPr.getElementsByTagNameNS(ns, 'cols')[0];
    const typeEl = sectPr.getElementsByTagNameNS(ns, 'type')[0];

    const attr = (el, name) => el?.getAttributeNS(ns, name) || el?.getAttribute(`w:${name}`) || el?.getAttribute(name);
    const widthTwips = Number(attr(pgSz, 'w')) || 11906; // A4 default
    const heightTwips = Number(attr(pgSz, 'h')) || 16838;
    const orient = attr(pgSz, 'orient') || (widthTwips > heightTwips ? 'landscape' : 'portrait');

    return {
      widthTwips,
      heightTwips,
      widthPt: twipsToPt(widthTwips),
      heightPt: twipsToPt(heightTwips),
      widthPx: twipsToPx(widthTwips),
      heightPx: twipsToPx(heightTwips),
      orientation: orient,
      margins: {
        top: twipsToPx(attr(pgMar, 'top') ?? 1440),
        right: twipsToPx(attr(pgMar, 'right') ?? 1440),
        bottom: twipsToPx(attr(pgMar, 'bottom') ?? 1440),
        left: twipsToPx(attr(pgMar, 'left') ?? 1440),
        header: twipsToPx(attr(pgMar, 'header') ?? 708),
        footer: twipsToPx(attr(pgMar, 'footer') ?? 708),
        gutter: twipsToPx(attr(pgMar, 'gutter') ?? 0),
      },
      columns: Math.max(1, Number(attr(cols, 'num')) || 1),
      type: attr(typeEl, 'val') || 'nextPage',
    };
  };

  for (const node of body.children) {
    if (node.localName === 'p') {
      const s = node.getElementsByTagNameNS(ns, 'sectPr')[0];
      if (s) specs.push(readSect(s));
    } else if (node.localName === 'sectPr') {
      specs.push(readSect(node));
    }
  }
  return specs;
}

// docx-preview renders every source section (<w:sectPr>) as an <article> and
// only starts a new page when the page size or orientation changes. Word
// documents with same-size sections (for example files exported from PDF
// tools) put all of those articles on one page, and framed paragraphs from
// later sections then overlap the first page. Split such articles into their
// own pages before positioning framed paragraphs.
export function sourceSectionTypes(body, ns) {
  const types = [];
  let open = false;
  for (const node of body.children) {
    if (node.localName !== 'p') continue;
    open = true;
    const sectPr = node.getElementsByTagNameNS(ns, 'sectPr')[0];
    if (!sectPr) continue;
    const type = sectPr.getElementsByTagNameNS(ns, 'type')[0]?.getAttributeNS(ns, 'val') || 'nextPage';
    types.push(type);
    open = false;
  }
  if (open) types.push('nextPage');
  return types;
}

export function splitSectionsByPageBreak(root, types) {
  const sections = Array.from(root.children).filter((el) => el.localName === 'section');
  const articles = sections.flatMap((section) => Array.from(section.children).filter((el) => el.localName === 'article'));
  if (articles.length < 2 || articles.length !== types.length) return;
  let index = 0;
  for (const section of sections) {
    const own = Array.from(section.children).filter((el) => el.localName === 'article');
    let anchor = section;
    for (let position = 0; position < own.length; position++) {
      const type = types[index++];
      // Sections that already hold a single article are a page on their own.
      if (position === 0 || type === 'continuous' || type === 'nextColumn') continue;
      const next = section.cloneNode(false);
      anchor.after(next);
      anchor = next;
      next.append(own[position]);
    }
  }
}

// docx-preview handles normal paragraphs but ignores absolute Word frame coordinates.
// Only pair top-level paragraphs when pagination has not split any of them.
export async function applyWordLayout(root, data, archive) {
  const zip = archive || await JSZip.loadAsync(data);
  const xml = await zip.file('word/document.xml')?.async('string');
  if (!xml) return;
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const body = doc.getElementsByTagNameNS('*', 'body')[0];
  if (!body) return;
  const ns = body.namespaceURI;
  splitSectionsByPageBreak(root, sourceSectionTypes(body, ns));
  if (!/framePr|:anchor\b/.test(xml)) return;
  const source = Array.from(body.children).filter(node => node.localName === 'p');
  const paragraphs = root.querySelectorAll('section > article > p');
  if (source.length !== paragraphs.length) return;
  source.forEach((node, index) => {
    const p = paragraphs[index];
    const page = p.closest('section');
    const frame = node.getElementsByTagNameNS(ns, 'framePr')[0];
    const attr = key => frame?.getAttributeNS(ns, key);
    if (attr('hAnchor') === 'page' && attr('vAnchor') === 'page' &&
        ['x','y','w'].every(key => /^-?\d+$/.test(attr(key))) && Number(attr('w')) > 0) {
      page.style.position = 'relative';
      Object.assign(p.style, {
        position: 'absolute', left: `${attr('x') / 20}pt`, top: `${attr('y') / 20}pt`,
        width: `${attr('w') / 20}pt`, margin: '0', float: 'none',
      });
      // PDF-derived blocks have explicit line breaks. Fit substituted fonts
      // horizontally instead of wrapping into the next block.
      if (attr('wrap') === 'none' && !p.querySelector('img')) {
        p.style.whiteSpace = 'pre';
        p.style.fontFamily ||= '"Times New Roman", serif';
        for (const span of p.querySelectorAll('span')) {
          span.style.whiteSpace = 'pre';
          span.style.overflowWrap = 'normal';
        }
        if (p.clientWidth && p.scrollWidth > p.clientWidth) {
          p.style.transformOrigin = 'top left';
          p.style.transform = `scaleX(${p.clientWidth / p.scrollWidth})`;
        }
      }
      return;
    }
    // Recognize a full-page PDF image anchored to the page, not inline artwork.
    const anchor = node.getElementsByTagNameNS('*', 'anchor')[0];
    if (!anchor || p.textContent.trim() || page.querySelectorAll('img').length !== 1 ||
        page.querySelector('article').textContent.trim()) return;
    const child = name => Array.from(anchor.children).find(el => el.localName === name);
    const extent = child('extent');
    const image = p.querySelector('img');
    if (!image || !extent || !['positionH','positionV'].every(key =>
      child(key)?.getAttribute('relativeFrom') === 'page' && child(key).textContent === '0')) return;
    const width = Number(extent.getAttribute('cx')) / 9525;
    const height = Number(extent.getAttribute('cy')) / 9525;
    const pageHeight = parseFloat(page.ownerDocument.defaultView.getComputedStyle(page).minHeight);
    if (!(Math.abs(page.offsetWidth - width) <= 2 && Math.abs(pageHeight - height) <= 2)) return;
    page.style.position = 'relative';
    page.append(image);
    p.remove();
    Object.assign(image.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', margin: '0' });
    image.dataset.pageArtwork = 'true';
  });
}
