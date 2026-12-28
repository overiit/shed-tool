import { useLayoutEffect, useRef } from "react";

// A grid row in the narrow panel may span only half a row on the page.
// Keep an asset in view, plus the exact scroll offsets for an immediate return.
type Position = {
  list: HTMLElement;
  top: number;
  tile?: HTMLElement;
  offset: number;
  navX: number;
  navY: number;
  outer: number;
  inspector: number;
};
function read(root: HTMLElement): Position {
  const list = root.querySelector<HTMLElement>(".assetlist")!;
  const nav = root.querySelector("nav")!;
  const top = list.getBoundingClientRect().top;
  const tile = Array.from(list.querySelectorAll<HTMLElement>(".tileWrap")).find(
    (el) => el.getBoundingClientRect().bottom > top,
  );
  return {
    list,
    top: list.scrollTop,
    tile,
    offset: tile ? tile.getBoundingClientRect().top - top : 0,
    navX: nav.scrollLeft,
    navY: nav.scrollTop,
    outer: root.scrollTop,
    inspector: root.querySelector(".inspectAsset")?.scrollTop || 0,
  };
}
export function useExplorerSize(expanded: boolean, scope: string) {
  const ref = useRef<HTMLElement>(null);
  const prev = useRef<{ from: Position; arrived: Position } | undefined>(
    undefined,
  );
  const pending = useRef<Position | undefined>(undefined);
  function resize(change: () => void) {
    if (ref.current) pending.current = read(ref.current);
    change();
  }
  useLayoutEffect(() => {
    const root = ref.current,
      source = pending.current;
    pending.current = undefined;
    if (!root || !source || !root.contains(source.list)) {
      prev.current = undefined;
      return;
    }
    const { list, tile } = source;
    const before = prev.current?.from,
      arrived = prev.current?.arrived;
    const sameList = before?.list === list;
    if (
      sameList &&
      arrived &&
      source.top === arrived.top &&
      source.tile === arrived.tile &&
      source.offset === arrived.offset
    ) {
      list.scrollTop = before.top;
    } else if (tile) {
      list.scrollTop +=
        tile.getBoundingClientRect().top -
        list.getBoundingClientRect().top -
        source.offset;
    }
    if (sameList) {
      root.scrollTop = before.outer;
      const nav = root.querySelector("nav")!;
      nav.scrollTo(before.navX, before.navY);
      const inspector = root.querySelector(".inspectAsset");
      if (inspector) inspector.scrollTop = before.inspector;
    }
    prev.current = { from: source, arrived: read(root) };
  }, [expanded, scope]);
  return { ref, resize };
}
