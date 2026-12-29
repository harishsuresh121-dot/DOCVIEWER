// Plans page boundaries for rendered flowing documents (legacy .doc) so page
// breaks land between paragraphs or table rows instead of cutting a line of
// text in half. Continuation pages reserve `inset` pixels at the top.
export function planDocPages({ height, pageHeight, blockTops = [], inset = 40 }) {
  const total = Math.max(0, Math.round(height));
  const page = Math.max(1, Math.round(pageHeight));
  const pad = Math.max(0, Math.min(Math.round(inset), Math.floor(page / 4)));
  const tops = [...new Set(blockTops.filter(Number.isFinite).map((value) => Math.round(value)))]
    .filter((value) => value > 0)
    .sort((a, b) => a - b);
  const minFill = page * 0.35;
  const pages = [];
  let start = 0;
  while (start < total) {
    const top = pages.length ? pad : 0;
    const capacity = Math.max(1, page - top);
    const limit = start + capacity;
    if (total <= limit) {
      pages.push({ start, end: total, top });
      break;
    }
    let cut = 0;
    for (const value of tops) {
      if (value <= start + 1) continue;
      if (value > limit) break;
      cut = value;
    }
    if (cut - start < minFill) cut = limit;
    pages.push({ start, end: cut, top });
    start = cut;
  }
  return pages.length ? pages : [{ start: 0, end: 0, top: 0 }];
}
