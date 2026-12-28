import { useEffect, useState } from "react";
import { Plus, X } from "lucide-react";
import { call } from "./native";
import { Shell, type Program } from "./terminal";
import { uuid } from "./state";
import { confirmAction } from "./confirm";
import { validProfile, type ProviderName } from "../sync/runner-accounts";
import type { AccessKey } from "../sync/client";

const names = { codex: "Codex", claude: "Claude Code" };
const providers = ["codex", "claude"] as const;
type Profiles = Record<ProviderName, string[]> & {
  active: Record<ProviderName, string>;
};
const list = (root: string, args = {}) =>
  call<Profiles>("agent", root, "accounts", args);
const label = (name: string) => (name === "default" ? "System CLI" : name);
function options(items: string[]) {
  return items.map((profile) => (
    <option key={profile} value={profile}>
      {label(profile)}
    </option>
  ));
}

export function Accounts({
  root,
  refresh,
}: {
  root: string;
  refresh: () => void;
}) {
  const [accounts, setAccounts] = useState<Profiles>();
  const [add, setAdd] = useState<ProviderName>();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [login, setLogin] = useState<Program & { id: string }>();
  const [done, setDone] = useState<number>();
  useEffect(() => {
    let current = true;
    list(root)
      .then((profiles) => {
        if (current) setAccounts(profiles);
      })
      .catch((e) => {
        if (current) setError(String(e));
      });
    return () => {
      current = false;
    };
  }, [root]);
  async function select(
    provider: ProviderName,
    profile: string,
    create = false,
  ) {
    setBusy(true);
    setError("");
    try {
      setAccounts(await list(root, { provider, profile, create }));
      setAdd(undefined);
      setName("");
      if (create) start(provider, profile, "login");
      else refresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  function start(provider: ProviderName, profile: string, op: string) {
    setDone(undefined);
    setLogin({ id: uuid(), name: "auth", args: [provider, profile, op] });
  }
  const locked = busy || !!login;
  return (
    <section style={{ display: "grid", gap: 10 }}>
      <strong>Accounts on this computer</strong>
      <small>
        New local requests use these profiles across projects. System CLI uses
        your existing sign-in. Named profiles have separate settings and
        sessions. Runners use their own mappings.
      </small>
      {accounts &&
        providers.map((provider) => {
          const profile = accounts.active[provider];
          return (
            <div key={provider}>
              <div className="row wrap">
                <strong>{names[provider]}</strong>
                <select
                  className="grow"
                  style={{ width: "auto" }}
                  aria-label={names[provider] + " profile"}
                  disabled={locked}
                  value={profile}
                  onChange={(e) => void select(provider, e.target.value)}
                >
                  {options(accounts[provider])}
                </select>
                <button
                  type="button"
                  className="outline"
                  disabled={locked}
                  onClick={() => start(provider, profile, "login")}
                >
                  Sign in
                </button>
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => {
                    setName("");
                    setAdd(provider);
                  }}
                >
                  <Plus />
                  Add profile
                </button>
                <button
                  type="button"
                  disabled={locked}
                  onClick={async () => {
                    if (
                      await confirmAction(
                        "Sign out of " +
                          names[provider] +
                          " for " +
                          label(profile) +
                          " on this computer? Other apps using this profile will also be signed out.",
                      )
                    )
                      start(provider, profile, "logout");
                  }}
                >
                  Sign out
                </button>
              </div>
              {add === provider && (
                <div>
                  <label>
                    Local profile name
                    <input
                      autoFocus
                      placeholder="studio"
                      maxLength={32}
                      value={name}
                      onChange={(e) => setName(e.target.value.toLowerCase())}
                    />
                  </label>
                  <small>
                    {accounts[provider].includes(name)
                      ? "This profile already exists."
                      : "Start with a letter or digit. Use lowercase letters, digits, hyphens or underscores."}
                  </small>
                  <div className="row">
                    <button
                      type="button"
                      className="primary"
                      disabled={
                        locked ||
                        !validProfile(name) ||
                        accounts[provider].includes(name)
                      }
                      onClick={() => void select(provider, name, true)}
                    >
                      Create and sign in
                    </button>
                    <button type="button" onClick={() => setAdd(undefined)}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      {login && (
        <div>
          <div className="row">
            <strong className="grow">
              {login.args[0]} / {label(login.args[1])}
            </strong>
            <button
              type="button"
              onClick={() => {
                setLogin(undefined);
                refresh();
              }}
            >
              <X />
              Close
            </button>
          </div>
          <small>
            Follow the CLI instructions here. Keep any sign-in codes private.
          </small>
          <div
            style={{
              display: "flex",
              height: 235,
              background: "#191918",
              minWidth: 0,
            }}
          >
            <Shell
              id={login.id}
              root={root}
              program={login}
              ended={(code) => {
                setDone(code);
                refresh();
              }}
            />
          </div>
          {done !== undefined && (
            <p role="status">
              {done === 0
                ? "Account updated."
                : "The CLI did not finish. Close this panel and try again."}
            </p>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

type MappingProps = {
  root: string;
  members: AccessKey[];
  clear: boolean;
  onClear: (enabled: boolean) => void;
  mappings: string[];
  change: (mappings: string[]) => void;
};
export function RunnerAccounts({
  root,
  members,
  clear,
  onClear,
  mappings,
  change,
}: MappingProps) {
  const [accounts, setAccounts] = useState<Profiles>();
  const [member, setMember] = useState("owner");
  const [error, setError] = useState("");
  const identities = [{ id: "owner", label: "Owner" }, ...members];
  const subject = identities.find((k) => k.id === member);
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open)
          list(root)
            .then(setAccounts)
            .catch((e) => setError(String(e)));
      }}
    >
      <summary>Runner accounts on this computer</summary>
      <p>
        Stop this runner before restarting it. Add a mapping for each provider a
        member may use. A runner allows the owner and one approved teammate at a
        time. Mappings do not grant access. Sign in here under Accounts first.
        Changing these assignments replaces all saved mappings on the next
        start.
      </p>
      <label>
        Team member
        <select value={member} onChange={(e) => setMember(e.target.value)}>
          {identities.map((k) => (
            <option value={k.id} key={k.id}>
              {k.label}
              {k.id === "owner" ? "" : " / " + k.id.slice(0, 8)}
            </option>
          ))}
        </select>
      </label>
      {accounts &&
        subject &&
        providers.map((provider) => {
          const key = member + ":" + provider + "=";
          const selection =
            mappings.find((m) => m.startsWith(key))?.slice(key.length) ?? "";
          return (
            <label key={provider}>
              {names[provider]}
              <select
                value={selection}
                onChange={(e) => {
                  const next = mappings.filter((m) => !m.startsWith(key));
                  if (e.target.value) next.push(key + e.target.value);
                  change(next);
                }}
              >
                <option value="">Unassigned</option>
                {options(accounts[provider])}
              </select>
            </label>
          );
        })}
      <small>
        {mappings.length ? (
          "Replace saved mappings on start"
        ) : (
          <label className="prefLine">
            <input
              type="checkbox"
              checked={clear}
              onChange={(e) => onClear(e.target.checked)}
            />
            Clear saved mappings on start. Otherwise restarts retain previous
            mappings. With no mappings only the owner can use system accounts.
          </label>
        )}
      </small>
      {mappings.map((m) => {
        const [id, provider, profile] = m.split(/[:=]/);
        const who = identities.find((person) => person.id === id);
        return (
          <div className="row" key={m} title={m}>
            <span className="grow" style={{ overflowWrap: "anywhere" }}>
              {who?.label || "Removed member"} /{" "}
              {names[provider as ProviderName]} / {label(profile)}
            </span>
            <button
              title="Remove mapping"
              onClick={() => change(mappings.filter((x) => x !== m))}
            >
              <X />
            </button>
          </div>
        );
      })}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
