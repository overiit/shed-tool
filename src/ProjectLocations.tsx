import { LaptopMinimal, Plus, Server } from "lucide-react";
import { type Host } from "./hosts";

export function ProjectLocations({
  hosts,
  active,
  select,
  busy,
  add,
}: {
  hosts: Host[];
  active?: string;
  select: (host?: Host) => void;
  busy: boolean;
  add: () => void;
}) {
  return (
    <nav className="projectLocations" aria-label="Project locations">
      <button
        disabled={busy}
        aria-current={active === ""}
        onClick={() => select()}
      >
        <LaptopMinimal /> This computer
      </button>
      <small>Servers</small>
      {hosts.map((h) => {
        const url = new URL(h.url);
        return (
          <button
            key={h.url}
            disabled={busy}
            title={h.url}
            aria-current={active === h.url}
            onClick={() => select(h)}
          >
            <Server />
            <span>
              {url.host}
              {url.pathname === "/" ? "" : url.pathname}
            </span>
          </button>
        );
      })}
      <button disabled={busy} aria-current={active === undefined} onClick={add}>
        <Plus /> Add server
      </button>
    </nav>
  );
}
