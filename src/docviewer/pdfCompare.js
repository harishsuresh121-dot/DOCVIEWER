// Pure-JS local PDF text comparison helper (100% offline).
// Compares two documents page-by-page using exact line differences (no fake scores).

/**
 * Compare two arrays of page text strings.
 * Returns per-page added/removed lines and summary counts.
 */
export function compareDocumentTexts(pagesA = [], pagesB = []) {
  const maxPages = Math.max(pagesA.length, pagesB.length);
  const diffs = [];
  let addedTotal = 0;
  let removedTotal = 0;
  let identicalPages = 0;

  for (let i = 0; i < maxPages; i++) {
    const linesA = String(pagesA[i] || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const linesB = String(pagesB[i] || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const setA = new Set(linesA);
    const setB = new Set(linesB);
    const removed = linesA.filter((l) => !setB.has(l));
    const added = linesB.filter((l) => !setA.has(l));
    addedTotal += added.length;
    removedTotal += removed.length;
    const identical = added.length === 0 && removed.length === 0;
    if (identical) identicalPages += 1;
    diffs.push({ page: i + 1, identical, added, removed });
  }

  return {
    pagesA: pagesA.length,
    pagesB: pagesB.length,
    identicalPages,
    changedPages: maxPages - identicalPages,
    addedTotal,
    removedTotal,
    diffs,
  };
}
