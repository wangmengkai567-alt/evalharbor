import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { RunRow } from "../utils/runs";
import { SampleCard } from "./SampleCard";

interface Props {
  rows: RunRow[];
  selected: RunRow | null;
  onSelect: (row: RunRow, replace?: boolean) => void;
  onClearFilter?: () => void;
}

export function TracePanel({ rows, selected, onSelect, onClearFilter }: Props) {
  const vpRef = useRef<HTMLDivElement>(null);
  const stackRef = useRef<HTMLDivElement>(null);
  const [openKey, setOpenKey] = useState(selected?.key);
  const scrollSelection = useRef<string | null>(null);
  const positionedAt = useRef<number | null>(null);

  useLayoutEffect(() => {
    const vp = vpRef.current;
    if (!vp) return;
    const card = stackRef.current?.querySelector<HTMLElement>('[aria-current="true"]');
    if (card && selected && selected.key === openKey && scrollSelection.current !== selected.key) {
      vp.scrollTop += card.getBoundingClientRect().top - vp.getBoundingClientRect().top - 12;
    }
    // Collapsing the last card can also clamp scrollTop and dispatch a scroll event.
    positionedAt.current = vp.scrollTop;
  }, [rows, selected, openKey]);

  useLayoutEffect(() => {
    // Scroll selection changes the link without resizing the card being read.
    if (scrollSelection.current !== selected?.key) setOpenKey(selected?.key);
    scrollSelection.current = null;
  }, [selected, rows]);

  const toggle = useCallback((row: RunRow, current: boolean) => {
    if (!current) onSelect(row);
    else setOpenKey((key) => key === row.key ? undefined : row.key);
  }, [onSelect]);

  function trackScroll() {
    const vp = vpRef.current;
    const cards = stackRef.current?.children;
    if (!vp || !cards?.length || !selected || positionedAt.current === vp.scrollTop) return;
    positionedAt.current = null;
    // Find the card containing the reading line, including long expanded traces.
    const line = vp.getBoundingClientRect().top + 40;
    let start = 0;
    let end = cards.length;
    while (start + 1 < end) {
      const mid = Math.floor((start + end) / 2);
      if (cards[mid].getBoundingClientRect().top <= line) start = mid;
      else end = mid;
    }
    const next = rows[start];
    if (next !== selected) {
      scrollSelection.current = next.key;
      onSelect(next, true);
    }
  }

  return (
    <article className="panel trace wide">
      {rows.length ? (
        <div className="vpager" id="trace-vpager" ref={vpRef} onScroll={trackScroll}>
          <div className="sstack" ref={stackRef}>
            {rows.map((row, index) => (
              <SampleCard
                key={row.key}
                row={row}
                index={index}
                total={rows.length}
                selected={row === selected}
                open={openKey === row.key}
                onToggle={toggle}
              />
            ))}
          </div>
        </div>
      ) : (
        <div className="pane-empty" id="trace-empty" role="status">
          {onClearFilter ? "没有符合筛选条件的运行。" : "该实验尚无运行记录。"}
          {onClearFilter && <button type="button" className="console-link" onClick={onClearFilter}>清除筛选</button>}
        </div>
      )}
    </article>
  );
}
