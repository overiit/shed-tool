import type { Invitation } from "./ProjectStart";
import { useState } from "react";
import {
  projectUrl,
  SyncClient,
  HttpError,
  GatewayError,
  InvitationError,
  directory,
  type Config,
} from "../sync/client";
import { base, parseInvite, remember, type Host } from "./hosts";
import { VersionCheck } from "./ConnectionCheck";
import { InvitationScope } from "./Invitation";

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
  const [issue, report] = useState<InvitationError>();
  const [replace, changeLink] = useState(false);
  const [draft, setDraft] = useState("");
  const rejected = issue?.retry === false;
  function replacement(text: string) {
    if (!text.includes("#invite=")) {
      fail("Paste the full link, including the invitation code.");
      return;
    }
    change(text);
  }
  function change(value: string) {
    report(undefined);
    clearError();
    fail("");
    try {
      const link = parseInvite(value);
      if (link) {
        setDraft("");
        changeLink(false);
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
      fail(
        "This link looks incomplete. Paste the full invitation from the owner.",
      );
      linked(false);
      address("");
      key("");
    }
  }
  async function save(member: Config) {
    try {
      await remember(member, true);
    } catch {
      throw Error(
        "Could not save your sign-in on this device. Check available disk space and retry in this window.",
      );
    }
  }
  async function connect() {
    if (redeemed) {
      await save(redeemed);
      return redeemed;
    }
    const server = base(url);
    if (!invite)
      return { url: server, key: secret.trim(), nickname: nick.trim() };
    const prior = hosts.find((h) => h.url === server);
    if (prior) {
      try {
        const { projects } = await directory(server, prior.key);
        const target = projectUrl(url);
        const directoryOnly = !fromLink && server === target;
        const existing = projects.find(
          (row) =>
            ((!!row.path || fromLink) &&
              projectUrl(server, row.path) === target) ||
            (!row.path && target === projectUrl(server, "/p/" + row.id)),
        );
        if (existing || directoryOnly) {
          const current = {
            ...prior,
            url: existing ? projectUrl(server, existing.path) : server,
            projectId: existing?.id,
            nickname: nick.trim(),
          };
          await save(current);
          return current;
        }
        throw Error(
          "This project is missing from your saved server. Open the saved server or ask its owner for a new link. This invitation is unused.",
        );
      } catch (e) {
        if (
          !(e instanceof HttpError) ||
          e instanceof GatewayError ||
          e.code !== 401
        )
          throw e;
      }
    }
    try {
      const member = await SyncClient.join(
        url,
        secret.trim(),
        nick.trim(),
        async (config) => {
          retain(config);
          report(undefined);
          await save(config);
        },
      );
      return member;
    } catch (e) {
      if (e instanceof InvitationError) report(e);
      throw e;
    }
  }
  const returning = fromLink && hosts.find((h) => h.url === base(url));
  const savedAddress =
    invite &&
    !fromLink &&
    hosts.some((h) => {
      try {
        return h.url === base(url);
      } catch {
        return false;
      }
    });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (busy || rejected) return;
        if (replace) return replacement(draft);
        if (!secret.trim() || !nick.trim()) return;
        submit(connect, invite);
      }}
    >
      {replace ? (
        <label>
          New invitation link
          <input
            type="password"
            autoComplete="off"
            autoFocus
            aria-label="New invitation link"
            placeholder="Paste the full link from the owner"
            value={draft}
            onChange={(e) => {
              fail("");
              setDraft(e.target.value);
            }}
            onPaste={(e) => {
              e.preventDefault();
              replacement(e.clipboardData.getData("text/plain").trim());
            }}
          />
        </label>
      ) : initial.invitation ? (
        <div className="joinTarget">
          <strong>
            <bdi dir="ltr">{base(url)}</bdi>
          </strong>
          {!issue && !redeemed && (
            <small>
              Invitation recognized. Continue only if you trust this server.
            </small>
          )}
        </div>
      ) : (
        <>
          <h3>
            {initial.url && hosts.some((h) => h.url === initial.url)
              ? "Edit connection"
              : "Connect to a server"}
          </h3>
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
      {!replace && !error && !busy && !redeemed && !issue && (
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
      {redeemed ? (
        <small>
          Invitation accepted. Retry loading the project with your new sign-in.
        </small>
      ) : replace || (issue && fromLink) ? null : returning ? (
        <small>
          Already connected. Shed will try your saved key first. If it still
          works, your invitation stays unused.
        </small>
      ) : initial.invitation ? (
        <small>
          Choose a folder next. Existing work stays private unless shared.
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
                    report(undefined);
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
              report(undefined);
              key(e.target.value);
            }}
          />
          <small>
            {savedAddress
              ? "Shed will use your saved sign-in if it still works. Your code will stay unused. Paste a full invitation link to open a specific project."
              : invite
                ? "Use a one-time invitation from the server owner."
                : "You can find this key on your server or ask the owner for an invitation."}{" "}
            Nothing is shared until you link a project.
          </small>
        </>
      )}
      {invite && !replace && !rejected && !redeemed && url.trim() && (
        <InvitationScope url={url} />
      )}
      {!replace && !rejected && !redeemed && (
        <small>Shed saves your sign-in on this device.</small>
      )}
      <div className="row">
        {replace ? (
          <button className="primary" disabled={!draft.trim()}>
            Check link
          </button>
        ) : (
          !rejected && (
            <button
              className="primary"
              disabled={
                busy || replace || !!error || !secret.trim() || !nick.trim()
              }
            >
              {redeemed
                ? "Retry connection"
                : issue?.retry
                  ? "Retry invitation"
                  : invite
                    ? returning
                      ? "Continue"
                      : "Accept invitation"
                    : "Connect server"}
            </button>
          )
        )}
        {!busy && (redeemed || (fromLink && issue)) && (
          <button
            type="button"
            className={rejected ? "primary" : "outline"}
            onClick={() => {
              clearError();
              fail("");
              report(undefined);
              retain(undefined);
              key("");
              address("");
              linked(false);
              changeLink(true);
            }}
          >
            Use another invitation
          </button>
        )}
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
