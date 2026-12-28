import {
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Attachment } from "./media";

export type Groups = [string, Attachment[]][];
type Row = {
  top: number;
  start: number;
  count: number;
  group: Attachment[];
  heading?: string;
};

function layout(groups: Groups, columns: number, height: number) {
  let total = 0;
  const rows: Row[] = [];
  for (const [label, group] of groups) {
    if (label) {
      rows.push({ top: total, heading: label, start: 0, count: 0, group });
      total += 34;
    }
    for (let start = 0; start < group.length; start += columns) {
      rows.push({
        top: total,
        start,
        count: Math.min(columns, group.length - start),
        group,
      });
      total += height;
    }
  }
  return { rows, total };
}

function rowAt(rows: Row[], offset: number) {
  let low = 0,
    high = rows.length;
  while (high - low > 1) {
    const mid = Math.floor((high + low) / 2);
    if (rows[mid].top <= offset) low = mid;
    else high = mid;
  }
  return low;
}

export const AssetGrid = memo(function AssetGrid({
  groups,
  list,
  renderTile,
  reset,
}: {
  groups: Groups;
  list: boolean;
  renderTile: (a: Attachment, i: number) => ReactNode;
  reset: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, measure] = useState({ width: 0, height: 480 });
  const [top, scroll] = useState(0);
  const columns = list ? 1 : Math.max(1, Math.floor((size.width + 10) / 136));
  const height = list ? 56 : 138;
  const { rows, total } = useMemo(
    () => layout(groups, columns, height),
    [groups, columns, height],
  );
  const previous = useRef<{
    rows: Row[];
    top: number;
    anchor?: Row;
    offset: number;
  }>({ rows: [], top: 0, offset: 0 });
  useLayoutEffect(() => {
    const el = ref.current!;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      measure((old) =>
        old.width === width && old.height === height ? old : { width, height },
      );
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = ref.current!;
    const old = previous.current;
    const anchor = old.anchor ?? old.rows[rowAt(old.rows, old.top)];
    const offset = old.anchor ? old.offset : old.top - (anchor?.top ?? 0);
    const next =
      anchor &&
      rows.find(
        (r) =>
          r.group === anchor.group &&
          (anchor.heading
            ? r.heading
            : r.start <= anchor.start && r.start + r.count > anchor.start),
      );
    if (next) el.scrollTop = next.top + offset;
    previous.current = {
      rows,
      top: el.scrollTop,
      anchor: next ? anchor : undefined,
      offset,
    };
    scroll(el.scrollTop);
  }, [rows]);
  const first = Math.max(0, rowAt(rows, top) - 2);
  const end = rowAt(rows, top + size.height) + 3;
  return (
    <div
      ref={ref}
      className="assetlist"
      onScroll={(e) => {
        const value = e.currentTarget.scrollTop;
        if (previous.current.top !== value)
          previous.current = { rows, top: value, offset: 0 };
        scroll(value);
      }}
    >
      {!rows.length ? (
        <p>
          No assets here. <button onClick={reset}>View all media</button>
        </p>
      ) : (
        <div className="assetWindow" style={{ height: total }}>
          {rows.slice(first, end).map((row, i) =>
            row.heading ? (
              <h4 key={first + i} title={row.heading} style={{ top: row.top }}>
                {row.heading} / {row.group.length}
              </h4>
            ) : (
              <div
                className={list ? "tileRows" : "tiles"}
                key={first + i}
                style={{
                  top: row.top,
                  height: height - (list ? 0 : 10),
                  gridTemplateColumns: "repeat(" + columns + ",minmax(0,1fr))",
                }}
              >
                {row.group
                  .slice(row.start, row.start + row.count)
                  .map(renderTile)}
              </div>
            ),
          )}
        </div>
      )}
    </div>
  );
});
