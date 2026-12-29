import type { Invitation } from "./ProjectStart";
import { useState } from "react";
import {
  projectUrl,
  SyncClient,
  HttpError,
  directory,
  type Config,
} from "../sync/client";
import { base, parseInvite, type Host } from "./hosts";
import { VersionCheck } from "./ConnectionCheck";

export function ConnectServer({
  busy,
  clearError,
  initial,
  hosts,
  submit,
  saved,
  cancel,
}: {
  busy: boolean;
  clearError: () => void;
  initial: Pick<Host, "url" | "nickname"> & { invitation?: Invitation };
  hosts: Host[];
  submit: (connect: () => Promise<Config>, invited: boolean) => void;
  saved: (h: Host) => void;
  cancel?: () => void;
}) {
  const [url, address] = useState(initial.invitation?.url || initial.url);
  const [nick, nickname] = useState(initial.nickname);
  const [secret, key] = useState(initial.invitation?.code || "");
  const [invite, useInvite] = useState(!!initial.invitation || !initial.url);
  const [fromLink, linked] = useState(!!initial.invitation);
  const [error, fail] = useState("");
  const [redeemed, retain] = useState<Config>();
  function change(value: string) {
    clearError();
    fail("");
    try {
      const link = parseInvite(value);
      if (link) {
        address(link.url);
        linked(true);
        useInvite(true);
        key(link.code);
        return;
      }
      linked(false);
      if (value !== url && secret) key("");
      address(value);
    } catch {
      fail("Check the invitation and paste the full link.");
      key("");
    }
  }
  async function connect() {
    if (redeemed) return redeemed;
    const server = base(url);
    if (!invite)
      return { url: server, key: secret.trim(), nickname: nick.trim() };
    const prior = hosts.find((h) => h.url === server);
    if (prior) {
      try {
        const { projects } = await directory(server, prior.key);
        const existing = projects.find(
          (row) => !!row.path && projectUrl(server, row.path) === url,
        );
        if (existing)
          return {
            ...prior,
            url,
            projectId: existing.id,
            nickname: nick.trim(),
          };
        throw Error(
          "This project is missing from your saved server. Open the saved server or ask its owner for a new link. This invitation is unused.",
        );
      } catch (e) {
        if (!(e instanceof HttpError && [401, 403].includes(e.code))) throw e;
      }
    }
    const member = await SyncClient.join(url, secret.trim(), nick.trim());
    retain(member);
    return member;
  }
  const returning = fromLink && hosts.find((h) => h.url === base(url));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit(connect, invite);
      }}
    >
      {initial.invitation ? (
        <div className="joinTarget">
          <strong>
            <bdi dir="ltr">{base(url)}</bdi>
          </strong>
          <small>
            Invitation recognized. Continue only if you trust this server.
          </small>
        </div>
      ) : (
        <>
          <h3>{initial.url ? "Edit connection" : "Connect to a server"}</h3>
          <label>
            {initial.url
              ? "Server address"
              : "Invitation link or server address"}
            <input
              aria-label="Server address"
              required
              disabled={busy || !!redeemed}
              type="url"
              autoComplete="off"
              placeholder="Paste an invitation link or server address"
              value={url}
              onChange={(e) => change(e.target.value)}
            />
          </label>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {!error && !busy && !redeemed && (
        <VersionCheck
          key={url + invite}
          address={url}
          directory={!invite}
          onCheck={clearError}
        />
      )}
      <label>
        Nickname
        <input
          autoFocus={!!initial.invitation}
          maxLength={64}
          required
          disabled={busy || !!redeemed}
          placeholder="How teammates see you"
          value={nick}
          onChange={(e) => nickname(e.target.value)}
        />
      </label>
      {returning ? (
        <small>
          Already connected. Shed will try your saved key first. If it still
          works, your invitation stays unused.
        </small>
      ) : initial.invitation ? (
        <small>
          Next, choose a local folder or download a new copy. Your existing work
          stays local unless you choose to share it.
        </small>
      ) : fromLink ? (
        <small>
          Invitation recognized. Check that you trust{" "}
          <strong>
            <bdi dir="ltr">{base(url)}</bdi>
          </strong>{" "}
          before continuing. Nothing is shared until you link a project.
        </small>
      ) : (
        <>
          <div className="seg row" role="group" aria-label="Connect with">
            {["Invitation code", "API key"].map((kind, i) => (
              <button
                type="button"
                disabled={busy || !!redeemed}
                key={kind}
                aria-pressed={invite === (i === 0)}
                onClick={() => {
                  if (invite !== (i === 0)) {
                    clearError();
                    useInvite(i === 0);
                    key("");
                  }
                }}
              >
                {kind}
              </button>
            ))}
          </div>
          <input
            aria-label={invite ? "Invitation code" : "API key"}
            placeholder={
              invite ? "One-time invitation code" : "Paste your API key"
            }
            required
            autoComplete="off"
            type="password"
            disabled={busy || !!redeemed}
            value={secret}
            onChange={(e) => {
              clearError();
              key(e.target.value);
            }}
          />
          <small>
            {invite
              ? "Use a one-time invitation from the server owner."
              : "You can find this key on your server or ask the owner for an invitation."}{" "}
            Nothing is shared until you link a project.
          </small>
        </>
      )}
      <div className="row">
        <button
          className="primary"
          disabled={busy || !!error || !secret.trim() || !nick.trim()}
        >
          {redeemed
            ? "Retry connection"
            : invite
              ? returning
                ? "Continue"
                : "Accept invitation"
              : "Connect server"}
        </button>
        {returning && !redeemed && (
          <button
            type="button"
            disabled={busy}
            onClick={() => saved(returning)}
          >
            Open saved server
          </button>
        )}
        {cancel && (
          <button type="button" disabled={busy} onClick={cancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
