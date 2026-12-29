import { useState } from "react";
import { Snippet } from "./Snippet";

export function PrivateAccess({ server }: { server: string }) {
  const local = new URL(server);
  const target =
    local.protocol === "http:" &&
    ["localhost", "127.0.0.1"].includes(local.hostname) &&
    local.port
      ? "http://127.0.0.1:" + local.port
      : "";
  const [route, choose] = useState(target ? "private" : "domain");
  return (
    <details className="privateAccess">
      <summary>How can another computer connect?</summary>
      {target && (
        <div role="group" aria-label="Connection method" className="row wrap">
          <button
            type="button"
            aria-pressed={route === "private"}
            onClick={() => choose("private")}
          >
            Private network
          </button>
          <button
            type="button"
            aria-pressed={route === "domain"}
            onClick={() => choose("domain")}
          >
            Own domain
          </button>
        </div>
      )}
      {route === "private" ? (
        <>
          <p>
            On the same Tailscale network? Check{" "}
            <code>tailscale serve status</code> first. If HTTPS is free, run
            this on the host:
          </p>
          <Snippet
            name="private network command"
            text={"tailscale serve " + target}
          />
          <p>
            Paste the HTTPS address above. Keep this terminal open. Stop with
            Ctrl+C before closing Shed.
          </p>
        </>
      ) : (
        <>
          <p>
            Point your domain at a trusted HTTPS reverse proxy. Forward the
            entire site to <bdi dir="ltr">{target || local.origin}</bdi> on the
            same computer. Keep this server running.
          </p>
          <p>
            Paste the HTTPS address above. For an always-on server, open
            Settings and choose Host sync, then Team server.
          </p>
        </>
      )}
      <small>Access still requires an invitation or key.</small>
    </details>
  );
}
