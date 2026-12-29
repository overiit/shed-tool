import { useState } from "react";
import { Clipboard, Link2 } from "lucide-react";
import { base, inviteLink, localAddress, privateAddress } from "./hosts";
import { projectUrl } from "../sync/client";

export const memberScope =
  "Members can view and update every project on this server.";

export function InvitationScope({ url }: { url: string }) {
  let local = false;
  let scoped = false;
  try {
    local = localAddress(url);
    scoped = base(url) !== projectUrl(url);
  } catch {}
  return (
    <small className="invitationScope">
      <strong>{memberScope}</strong>
      {scoped && " The link sets the starting project."}
      {local && (
        <span className="localWarning">
          {" "}
          This address works only on the computer running the server.
        </span>
      )}
    </small>
  );
}

export type Grant =
  | { kind: "Invitation"; value: string; address: string; expires: number }
  | { kind: "API key"; value: string };

export function GrantReceipt({
  grant,
  server,
  done,
  notify,
}: {
  grant: Grant;
  server: string;
  done: () => void;
  notify: (message: string) => void;
}) {
  const [manual, select] = useState<{
    label: string;
    value: string;
    attempt: number;
  }>();
  const [other, show] = useState(false);
  const address = grant.kind === "Invitation" ? grant.address : server;
  const link =
    grant.kind === "Invitation" ? inviteLink(address, grant.value) : "";
  const test = localAddress(address);
  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      select(undefined);
      notify(label + " copied");
    } catch {
      notify("");
      select((previous) => ({
        label,
        value,
        attempt: (previous?.attempt ?? 0) + 1,
      }));
    }
  }
  const credentials = (
    <>
      <small>Server address</small>
      <code>{address}</code>
      <small>{link ? "Single-use code" : "Member key"}</small>
      <code>{grant.value}</code>
      <div className="row wrap">
        <button
          className="outline"
          onClick={() => copy("Server address", address)}
        >
          Copy address
        </button>
        <button
          className={link ? "outline" : "primary"}
          autoFocus={!link}
          onClick={() =>
            copy(link ? "Invitation code" : "Member key", grant.value)
          }
        >
          <Clipboard />
          Copy {link ? "code" : "key"}
        </button>
      </div>
    </>
  );
  return (
    <div className="grantReceipt">
      {test && (
        <strong className="localWarning">
          {link
            ? "Test link for this computer. It grants real server access."
            : "This address works only here. For another device, use the HTTPS address of this server."}
        </strong>
      )}
      {!test && (
        <small>
          {privateAddress(address)
            ? "This address may require your network or VPN."
            : "Teammates still need network access to this address."}
        </small>
      )}
      {grant.kind === "Invitation" ? (
        <>
          <p>
            Paste the link on Shed's start screen.{" "}
            {test
              ? "Keep it on this device."
              : "Send it privately to one person."}
          </p>
          <small>
            One use. Expires {new Date(grant.expires).toLocaleString()}.
          </small>
        </>
      ) : (
        <>
          <p>Save this key privately. It won't be shown again.</p>
          {credentials}
        </>
      )}
      <div className="row wrap">
        {link && (
          <button
            className="primary"
            autoFocus
            onClick={() => copy("Invitation link", link)}
          >
            <Link2 />
            {test ? "Copy test link" : "Copy invitation link"}
          </button>
        )}
        <button onClick={done}>Done</button>
      </div>
      {manual && (
        <div key={manual.attempt}>
          <small role="alert">
            Clipboard unavailable. Select the text and copy it manually.
          </small>
          <input
            aria-label={manual.label}
            autoFocus
            readOnly
            value={manual.value}
            onFocus={(e) => e.currentTarget.select()}
          />
        </div>
      )}
      {link && (
        <details onToggle={(e) => show(e.currentTarget.open)}>
          <summary>Other ways to join</summary>
          {other && (
            <div className="grantReceipt">
              <small>
                In Server projects, enter this address and choose Invitation
                code.
              </small>
              {credentials}
            </div>
          )}
        </details>
      )}
    </div>
  );
}
