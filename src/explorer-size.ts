import { useLayoutEffect, useRef } from "react";

type Position = {
  list: HTMLElement;
  navX: number;
  navY: number;
  outer: number;
  inspector: number;
};
function read(root: HTMLElement): Position {
  const list = root.querySelector<HTMLElement>(".assetlist")!;
  const nav = root.querySelector("nav")!;
  return {
    list,
    navX: nav.scrollLeft,
    navY: nav.scrollTop,
    outer: root.scrollTop,
    inspector: root.querySelector(".inspectAsset")?.scrollTop || 0,
  };
}
export function useExplorerSize(expanded: boolean, scope: string) {
  const ref = useRef<HTMLElement>(null);
  const prev = useRef<Position | undefined>(undefined);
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
    const before = prev.current;
    if (before?.list === source.list) {
      root.scrollTop = before.outer;
      const nav = root.querySelector("nav")!;
      nav.scrollTo(before.navX, before.navY);
      const inspector = root.querySelector(".inspectAsset");
      if (inspector) inspector.scrollTop = before.inspector;
    }
    prev.current = source;
  }, [expanded, scope]);
  return { ref, resize };
}
