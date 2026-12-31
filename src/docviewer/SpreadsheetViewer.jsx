// Full-height, incremental Excel/CSV spreadsheet viewer with NO 300-row limit.
// Supports text wrapping, auto-sized columns, preserved empty cells, merged cells,
// leading zeros, formatted currency/dates/percentages, multi-sheet tabs, sticky row/column
// headers, tap-to-inspect/copy complete cell values, and auto-loading more rows on scroll.
import React, { useMemo, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { buildSheetModel, columnLetter } from './sheetModel';

export { buildSheetModel };

const PAGE_STEP = 200;

export default function SpreadsheetViewer({ sheets = [], onOpenLink, onLinkMenu }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [visibleCount, setVisibleCount] = useState(PAGE_STEP);
  const [selected, setSelected] = useState(null);
  const [copied, setCopied] = useState(false);
  const scrollRef = useRef(null);

  const activeSheet = sheets[activeIndex] || sheets[0];
  const visibleRows = useMemo(
    () => (activeSheet ? activeSheet.rows.slice(0, visibleCount) : []),
    [activeSheet, visibleCount],
  );
  const remaining = activeSheet ? Math.max(0, activeSheet.totalRows - visibleRows.length) : 0;

  const handleScroll = (e) => {
    if (!remaining) return;
    const el = e.currentTarget;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 280) {
      setVisibleCount((prev) => prev + PAGE_STEP);
    }
  };

  const switchSheet = (idx) => {
    setActiveIndex(idx);
    setVisibleCount(PAGE_STEP);
    setSelected(null);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  };

  const copySelected = async () => {
    if (!selected) return;
    try {
      await navigator.clipboard.writeText(selected.value);
    } catch {
      /* fallback silent */
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  if (!activeSheet) {
    return <p className="dv-sheet-limit">This spreadsheet is empty.</p>;
  }

  return (
    <div className="dv-xlsx-viewer">
      {sheets.length > 1 && (
        <div className="dv-sheet-tabs" role="tablist" aria-label="Worksheets">
          {sheets.map((item, idx) => (
            <button
              key={item.name + idx}
              type="button"
              role="tab"
              aria-selected={idx === activeIndex}
              className={idx === activeIndex ? 'selected' : ''}
              onClick={() => switchSheet(idx)}
            >
              {item.name}
            </button>
          ))}
        </div>
      )}

      {selected && (
        <div className="dv-formula-bar" role="status" aria-label="Selected cell">
          <span className="dv-cell-ref">{selected.ref}</span>
          <span className="dv-cell-val">{selected.value || '(empty)'}</span>
          <button type="button" onClick={copySelected} aria-label="Copy cell value">
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
        </div>
      )}

      <div
        ref={scrollRef}
        className="dv-sheet-scroll"
        onScroll={handleScroll}
        data-testid="spreadsheet-scroll"
      >
        <div className="dv-sheet-meta">
          <strong>{activeSheet.name}</strong>
          <span>{activeSheet.totalRows} rows × {activeSheet.colCount} columns · Showing {visibleRows.length}</span>
        </div>
        <table className="dv-xlsx-table">
          <thead>
            <tr>
              <th className="dv-row-num" aria-label="Row number">#</th>
              {Array.from({ length: activeSheet.colCount }, (_, c) => (
                <th key={c} style={{ minWidth: activeSheet.colWidths?.[c] || 96 }}>
                  {columnLetter(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row, r) => (
              <tr key={r} data-row={r + 1}>
                <th className="dv-row-num">{r + 1}</th>
                {row.map((cell, c) => {
                  const key = `${r}:${c}`;
                  if (activeSheet.skipSet?.has(key)) return null;
                  const span = activeSheet.mergeMap?.get(key);
                  const ref = `${columnLetter(c)}${r + 1}`;
                  const isSel = selected?.ref === ref;
                  const linkInfo = activeSheet.links?.get(key);
                  return (
                    <td
                      key={c}
                      rowSpan={span?.rowSpan}
                      colSpan={span?.colSpan}
                      className={`${isSel ? 'is-selected' : ''} ${linkInfo ? 'is-link' : ''}`}
                      style={{ minWidth: activeSheet.colWidths?.[c] || 96 }}
                      onClick={() => {
                        setSelected({ ref, value: cell, link: linkInfo || null });
                      }}
                    >
                      {linkInfo ? (
                        <button
                          type="button"
                          className="dv-cell-link"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelected({ ref, value: cell, link: linkInfo });
                            if (linkInfo.internal) {
                              const targetIdx = linkInfo.sheetName
                                ? sheets.findIndex((s) => s.name.toLowerCase() === linkInfo.sheetName.toLowerCase())
                                : activeIndex;
                              if (targetIdx >= 0) {
                                setActiveIndex(targetIdx);
                                setSelected({ ref: linkInfo.cellRef || 'A1', value: '' });
                              }
                            } else {
                              onOpenLink?.(linkInfo.url, cell);
                            }
                          }}
                          onContextMenu={(e) => {
                            if (linkInfo.internal) return;
                            e.preventDefault();
                            onLinkMenu?.({ url: linkInfo.url, text: cell });
                          }}
                        >
                          {cell || linkInfo.label}
                        </button>
                      ) : cell}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>

        {remaining > 0 && (
          <div className="dv-sheet-more">
            <button type="button" className="dv-secondary" onClick={() => setVisibleCount((v) => v + 500)}>
              Load more rows ({remaining} remaining)
            </button>
            <button type="button" className="dv-secondary" onClick={() => setVisibleCount(activeSheet.totalRows)}>
              Show all {activeSheet.totalRows} rows
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
