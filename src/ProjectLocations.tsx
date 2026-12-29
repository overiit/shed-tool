import { useState, Fragment, type ReactNode } from "react";
import { LaptopMinimal, Plus, Server, Pencil } from "lucide-react";
import { type Host } from "./hosts";
import { localName, saveServerName, serverName } from "./server-labels";
import { searchText } from "./search";

function address(url: string) {
  const { host, pathname } = new URL(url);
  return host + (pathname === "/" ? "" : pathname);
}
export function LocationText({ value }: { value: string }) {
  return value.split(" / ").map((part, i) => (
    <Fragment key={i}>
      {i > 0 && " / "}
      <bdi>{part}</bdi>
    </Fragment>
  ));
}

export function ServerIdentity({ url }: { url: string }) {
  const name = serverName(url);
  return (
    <small className="serverIdentity">
      {name && (
        <>
          <bdi>{name}</bdi> /{" "}
        </>
      )}
      <bdi dir="ltr">{url}</bdi>
    </small>
  );
}

export function ServerHeading({
  url,
  busy,
  children,
  status,
}: {
  url: string;
  busy: boolean;
  children: ReactNode;
  status: string;
}) {
  const name = serverName(url);
  const [draft, setDraft] = useState<string>();
  const [error, fail] = useState("");
  function save(text: string) {
    try {
      saveServerName(url, text);
      setDraft(undefined);
    } catch (e) {
      fail(String((e as Error).message));
    }
  }
  if (draft !== undefined)
    return (
      <form
        className="serverLabelForm"
        onSubmit={(e) => {
          e.preventDefault();
          save(draft);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            setDraft(undefined);
          }
        }}
      >
        <label>
          Name on this device
          <input
            autoFocus
            autoComplete="off"
            disabled={busy}
            placeholder="Studio"
            value={draft}
            onChange={(e) => {
              fail("");
              setDraft(e.target.value);
            }}
            onPaste={(e) => {
              try {
                const { selectionStart, selectionEnd } = e.currentTarget;
                localName(
                  draft.slice(0, selectionStart ?? draft.length) +
                    e.clipboardData.getData("text") +
                    draft.slice(selectionEnd ?? draft.length),
                );
              } catch (err) {
                e.preventDefault();
                fail((err as Error).message);
              }
            }}
          />
        </label>
        <small>
          Only you see this name. The server address stays{" "}
          <bdi dir="ltr">{url}</bdi>.
        </small>
        {error && <p role="alert">{error}</p>}
        <div className="row wrap">
          <button className="primary" disabled={busy || !draft.trim()}>
            Save name
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setDraft(undefined)}
          >
            Cancel
          </button>
          {name && (
            <button type="button" disabled={busy} onClick={() => save("")}>
              Remove name
            </button>
          )}
        </div>
      </form>
    );
  const edit = name ? "Rename server on this device" : "Name this server";
  return (
    <div className="row directoryHead">
      <div className="grow">
        <div className="row">
          <h3>
            <bdi>{name || address(url)}</bdi>
          </h3>
          <button
            title={edit}
            aria-label={edit}
            disabled={busy}
            onClick={() => {
              fail("");
              setDraft(name);
            }}
          >
            <Pencil />
          </button>
        </div>
        {name && (
          <small>
            <bdi dir="ltr">{url}</bdi>
          </small>
        )}
        <small>{status}</small>
      </div>
      {children}
    </div>
  );
}

export function ProjectLocations({
  destinations = false,
  hosts,
  active,
  select,
  busy,
  add,
}: {
  destinations?: boolean;
  hosts: Host[];
  active?: string;
  select: (host?: Host) => void;
  busy: boolean;
  add: () => void;
}) {
  const [filter, search] = useState("");
  const matches =
    hosts.length > 1
      ? hosts.filter((h) => searchText(serverName(h.url) + " " + h.url, filter))
      : hosts;
  function choose(h?: Host) {
    search("");
    select(h);
  }
  return (
    <nav className="projectLocations" aria-label="Project locations">
      {!destinations && (
        <>
          <button
            disabled={busy}
            aria-current={active === ""}
            onClick={() => choose()}
          >
            <LaptopMinimal /> This computer
          </button>
          <small>Servers</small>
        </>
      )}
      {hosts.length > 1 && (
        <input
          type="search"
          autoComplete="off"
          spellCheck={false}
          aria-label="Find a server"
          placeholder="Find a server"
          value={filter}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape" && filter) {
              e.preventDefault();
              e.stopPropagation();
              search("");
            }
            if (e.key === "Enter" && !busy && matches.length === 1)
              choose(matches[0]);
          }}
        />
      )}
      {matches.map((h) => {
        const name = serverName(h.url);
        const host = address(h.url);
        return (
          <button
            key={h.url}
            disabled={busy}
            title={h.url}
            aria-current={active === h.url}
            onClick={() => choose(h)}
          >
            <Server />
            <span>
              <bdi>{name || host}</bdi>
              <small hidden={!destinations}>{h.nickname}</small>
              {name && <small dir="ltr">{host}</small>}
            </span>
          </button>
        );
      })}
      {!matches.length && filter && <span role="status">No servers found</span>}
      <button
        disabled={busy}
        aria-current={!destinations && active === undefined}
        onClick={() => {
          search("");
          add();
        }}
      >
        <Plus /> Add server
      </button>
    </nav>
  );
}
