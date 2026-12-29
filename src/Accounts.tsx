import { useEffect, useRef, useState } from "react";
import { Plus, X, Check, ExternalLink } from "lucide-react";
import { call } from "./native";
import { Shell, type Program } from "./terminal";
import { uuid } from "./state";
import { confirmAction, chooseAction } from "./confirm";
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

const guides = {
  codex: "https://developers.openai.com/codex/cli/",
  claude: "https://code.claude.com/docs/en/quickstart",
};
type State = {
  profile: string;
  installed: boolean;
  version: string;
  loggedIn: boolean;
  authChecked: boolean;
  missingFlags: string[] | null;
  testMessage?: string;
};
function ProviderSetup({
  root,
  provider,
  profile,
  locked,
  sign,
  refresh,
  testing,
  addProfile,
  children,
}: {
  root: string;
  provider: ProviderName;
  profile: string;
  locked: boolean;
  sign: (op: string) => void;
  refresh: () => void;
  testing: (value: boolean) => void;
  addProfile: () => void;
  children: React.ReactNode;
}) {
  const [state, set] = useState<State>();
  const [warning, warn] = useState("");
  const [pending, test] = useState(false);
  const [expired, reauthenticate] = useState(false);
  const [stopping, stop] = useState(false);
  const [passed, pass] = useState(false);
  const alive = useRef(false);
  const check = useRef("");
  const name = names[provider];
  async function cancel() {
    const id = check.current;
    if (!id) return;
    for (const delay of [0, 150, 500]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      if (check.current !== id) return;
      const result = await call<{ cancelled: boolean }>(
        "agent",
        root,
        "cancel",
        { id },
      ).catch(() => undefined);
      if (result?.cancelled) return;
    }
    if (alive.current && check.current === id) {
      stop(false);
      warn("Could not stop the request. Waiting for the provider.");
    }
  }
  useEffect(() => {
    let current = true;
    alive.current = true;
    call<State>("agent", root, "providerStatus", { provider })
      .then((s) => {
        if (current && s.profile === profile) set(s);
        else if (current) warn("The active profile changed. Check again.");
      })
      .catch(() => {
        if (current)
          warn(
            "Cannot check this profile. Close any other sign-in windows and check again.",
          );
      });
    return () => {
      current = false;
      alive.current = false;
      void cancel();
    };
  }, [root, profile, provider]);
  const unavailable = state && !state.installed;
  const updated = state?.missingFlags?.length;
  const blocked = provider === "claude" && !!updated && !state?.testMessage;
  const ready = state?.loggedIn && state.installed;
  const connected = ready && !blocked && !expired;
  const incomplete =
    state?.installed && (!state.authChecked || !state.missingFlags);
  const reason = !state
    ? warning
      ? "Check failed"
      : "Checking..."
    : unavailable
      ? "Tool unavailable"
      : blocked
        ? "Update required"
        : expired
          ? "Check sign-in"
          : !state.authChecked
            ? "Sign-in unknown"
            : !ready
              ? "Sign in needed"
              : passed
                ? "Reply received"
                : "Signed in";
  const guide = async () => {
    try {
      await call("assets", root, "web", { path: guides[provider] });
    } catch {
      warn("Open this page in your browser: " + guides[provider]);
    }
  };
  async function send() {
    if (!state || locked || !ready || !state.testMessage || check.current)
      return;
    const text =
      "Use " +
      name +
      " / " +
      label(profile) +
      " on this computer? This sends one request to the provider and may use your plan allowance or incur charges.\n\n" +
      state.testMessage +
      "\n\nShed uses an empty folder without project files or chat history. The reply is not added to your chat or shared with teammates.";
    if (
      (await chooseAction("Send test message?", text, "Send test message")) !==
        "accept" ||
      !alive.current ||
      check.current
    )
      return;
    const id = (check.current = "check-" + uuid());
    test(true);
    testing(true);
    reauthenticate(false);
    pass(false);
    warn("");
    try {
      const result = await call<{
        received?: boolean;
        cancelled?: boolean;
        error?: string;
        signIn?: boolean;
      }>("agent", root, "connectionTest", {
        provider,
        profile,
        id,
        approved: true,
        message: state.testMessage,
      });
      if (check.current === id) {
        pass(!!result.received);
        reauthenticate(!!result.signIn);
        warn(
          result.cancelled
            ? "Test stopped. The provider may have received the message."
            : result.error || "",
        );
      }
    } catch (e) {
      if (check.current === id) warn(String(e));
    } finally {
      check.current = "";
      if (alive.current) {
        stop(false);
        test(false);
        testing(false);
      }
    }
  }
  const showHelp = unavailable || updated || incomplete;
  return (
    <section aria-label={name} className="providerSetup">
      <div className="row wrap">
        <strong className="grow">{name}</strong>
        <span role="status" className={connected ? "connected" : ""}>
          {connected && <Check size={15} />}
          {reason}
        </span>
      </div>
      {state?.version && <small>{state.version}</small>}
      {unavailable ? (
        <p>
          Open the official guide and install the command line tool for your
          computer. A desktop app alone may not include it. Return here and
          check again. If it is still missing, restart Shed.
        </p>
      ) : blocked ? (
        <p>
          This Claude Code version cannot run in Shed. Update it using the
          guide, then check again.
        </p>
      ) : state?.installed && !state.authChecked ? (
        <p>
          Could not verify the current sign-in. Check the tool installation and
          try again.
        </p>
      ) : state && !ready ? (
        <p>
          Sign in through {name} and follow the browser instructions. Keep
          sign-in codes private.
        </p>
      ) : null}
      {updated ? (
        <details>
          <summary>
            {blocked
              ? "Missing features"
              : state?.testMessage
                ? "Update recommended for some features"
                : "Update to enable connection testing"}
          </summary>
          <small>Missing options: {state?.missingFlags?.join(", ")}</small>
        </details>
      ) : incomplete && state?.authChecked ? (
        <small>
          Could not verify which options are supported. Update the tool or check
          again.
        </small>
      ) : null}
      {state && (
        <div className="row wrap">
          {showHelp ? (
            <button
              className={unavailable ? "primary" : "outline"}
              onClick={guide}
            >
              <ExternalLink />
              {name} setup guide
            </button>
          ) : null}
          {state.installed && !ready && state.authChecked && !blocked && (
            <button
              className="primary"
              disabled={locked}
              onClick={() => sign("login")}
            >
              Sign in
            </button>
          )}
          {state.installed && !blocked && (!state.authChecked || expired) && (
            <button
              className="outline"
              disabled={locked}
              onClick={async () => {
                if (
                  (await confirmAction(
                    "Sign in again with " +
                      name +
                      " / " +
                      label(profile) +
                      "? This may change the account used by other apps on this computer.",
                  )) &&
                  alive.current
                )
                  sign("login");
              }}
            >
              Sign in again
            </button>
          )}
          {pending ? (
            <button
              disabled={stopping}
              onClick={() => {
                stop(true);
                warn("");
                void cancel();
              }}
            >
              Stop test
            </button>
          ) : (
            ready &&
            state.testMessage && (
              <button className="outline" disabled={locked} onClick={send}>
                Test connection
              </button>
            )
          )}
          <button disabled={locked} onClick={refresh}>
            Check again
          </button>
        </div>
      )}
      {!state && warning && (
        <button disabled={locked} onClick={refresh}>
          Check again
        </button>
      )}
      {pending && !warning && (
        <small role="status">
          {stopping
            ? "Stopping test..."
            : "Waiting for " + name + " to reply..."}
        </small>
      )}
      {passed && (
        <small role="status">
          {name} replied. Choose it in the chat model menu to start working.
        </small>
      )}
      {warning && <small role="alert">{warning}</small>}
      <div className="row wrap providerProfile">
        {children}
        <button
          type="button"
          disabled={locked || !state?.installed}
          onClick={addProfile}
        >
          <Plus /> Add profile
        </button>
        {ready && (
          <button
            disabled={locked}
            onClick={async () => {
              if (
                (await confirmAction(
                  "Sign out of " +
                    name +
                    " for " +
                    label(profile) +
                    " on this computer? Other apps using this profile will also be signed out.",
                )) &&
                alive.current
              )
                sign("logout");
            }}
          >
            Sign out
          </button>
        )}
      </div>
    </section>
  );
}

export function Accounts({ root }: { root: string }) {
  const [attempt, retry] = useState(0);
  const [testing, setTesting] = useState(false);
  const [loading, setLoading] = useState(true);
  const refresh = () => {
    setLoading(true);
    setAdd(undefined);
    retry((i) => i + 1);
  };
  const [accounts, setAccounts] = useState<Profiles>();
  const [add, setAdd] = useState<ProviderName>();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [login, setLogin] = useState<Program & { id: string }>();
  const [done, setDone] = useState<number>();
  const authPanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (login) authPanel.current?.scrollIntoView({ block: "nearest" });
  }, [login]);
  useEffect(() => {
    let current = true;
    setError("");
    list(root)
      .then((profiles) => {
        if (current) setAccounts(profiles);
      })
      .catch((e) => {
        if (current) setError(String(e));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [root, attempt]);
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
  const locked = loading || busy || !!login || testing;
  return (
    <section style={{ display: "grid", gap: 10 }}>
      <p>
        Connect one agent to get started. Shed checks local tools and sign-in
        without sending a message. Choose an existing sign-in or add a separate
        profile. These choices apply across projects on this computer.
      </p>
      {!accounts && !error && <small>Checking local profiles...</small>}
      {accounts &&
        providers.map((provider) => {
          const profile = accounts.active[provider];
          return (
            <div key={provider}>
              <ProviderSetup
                key={JSON.stringify([provider, profile, attempt])}
                root={root}
                provider={provider}
                profile={profile}
                locked={locked}
                sign={(op) => start(provider, profile, op)}
                refresh={refresh}
                testing={setTesting}
                addProfile={() => {
                  setName("");
                  setAdd(provider);
                }}
              >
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
              </ProviderSetup>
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
        <div ref={authPanel}>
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
      {error && (
        <p role="alert">
          {error}{" "}
          <button disabled={locked} onClick={refresh}>
            Check again
          </button>
        </p>
      )}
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
