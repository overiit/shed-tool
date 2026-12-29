import { useState } from "react";
import { SyncClient, HttpError, directory, type Config } from "../sync/client";
import { base, parseInvite, type Host } from "./hosts";

export function ConnectServer({
  busy,
  initial,
  hosts,
  submit,
  cancel,
}: {
  busy: boolean;
  initial: Pick<Host, "url" | "nickname">;
  hosts: Host[];
  submit: (connect: () => Promise<Config>, invited: boolean) => void;
  cancel?: () => void;
}) {
  const [url, address] = useState(initial.url);
  const [nick, nickname] = useState(initial.nickname);
  const [secret, key] = useState("");
  const [invite, useInvite] = useState(!initial.url);
  const [fromLink, linked] = useState(false);
  const [error, fail] = useState("");
  const [redeemed, retain] = useState<Config>();
  function change(value: string) {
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
        await directory(server, prior.key);
        throw Error(
          "Select the saved server to see your projects. Your invitation has not been used.",
        );
      } catch (e) {
        if (!(e instanceof HttpError && [401, 403].includes(e.code))) throw e;
      }
    }
    const member = await SyncClient.join(url, secret.trim(), nick.trim());
    retain(member);
    return member;
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit(connect, invite);
      }}
    >
      <h3>{initial.url ? "Edit connection" : "Connect to a server"}</h3>
      <label>
        {initial.url ? "Server address" : "Invitation link or server address"}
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
      {error && <p role="alert">{error}</p>}
      <label>
        Nickname
        <input
          maxLength={64}
          required
          disabled={busy || !!redeemed}
          placeholder="How teammates see you"
          value={nick}
          onChange={(e) => nickname(e.target.value)}
        />
      </label>
      {fromLink ? (
        <small>
          Invitation recognized. Confirm the server address and enter your
          nickname to join.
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
            onChange={(e) => key(e.target.value)}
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
              ? "Accept invitation"
              : "Connect server"}
        </button>
        {cancel && (
          <button type="button" disabled={busy} onClick={cancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
