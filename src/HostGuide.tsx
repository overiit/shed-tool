import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { APP_VERSION } from "../sync/version";
import { VersionCheck } from "./ConnectionCheck";
import { localAddress } from "./hosts";
import { repository, installServer, resumeServer } from "./hosting";

const { tag, release, dockerGuide, compose } = installServer(APP_VERSION);
export type Setup = { server: string; method: string };
const setupKey = "shed.hostGuide";
function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(setupKey) || "null");
    if (
      typeof saved?.server === "string" &&
      hostname(saved.server) &&
      ["Coolify", "Docker Compose"].includes(saved.method) &&
      [0, 1, 2].includes(saved.step)
    )
      return saved as Setup & { step: number };
  } catch {}
}
export function clearSetup() {
  try {
    localStorage.removeItem(setupKey);
  } catch {}
}
function hostname(input: string) {
  const host = input
    .trim()
    .replace(/^https:\/\//i, "")
    .replace(/\/$/, "")
    .toLowerCase();
  if (
    host.length > 253 ||
    !host.includes(".") ||
    !host
      .split(".")
      .every((piece) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(piece)) ||
    !/[a-z]$/.test(host)
  )
    return "";
  try {
    const url = new URL("https://" + host);
    if (url.hostname === host && !localAddress(url.href)) return host;
  } catch {}
  return "";
}

function Snippet({ name, text }: { name: string; text: string }) {
  const [saved, mark] = useState("");
  const [failed, fail] = useState("");
  return (
    <div className="setupSnippet">
      <code dir="ltr" tabIndex={0}>
        {text}
      </code>
      <button
        type="button"
        className="outline"
        aria-label={"Copy " + name}
        title={"Copy " + name}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            mark(text);
            fail("");
          } catch {
            mark("");
            fail(text);
          }
        }}
      >
        {saved === text ? <Check /> : <Copy />}
      </button>
      {failed === text && (
        <small role="alert">
          Clipboard unavailable. Select the text to copy it.
        </small>
      )}
      {saved === text && <small role="status">Copied {name}</small>}
    </div>
  );
}

export function HostGuide({
  connect,
  initial,
}: {
  connect: (setup: Setup) => void;
  initial?: Setup;
}) {
  const [last] = useState(restore);
  const [domain, set] = useState(initial?.server || last?.server || "");
  const [step, go] = useState(initial ? 2 : (last?.step ?? 0));
  const [method, choose] = useState(
    initial?.method || last?.method || "Coolify",
  );
  const host = hostname(domain);
  const server = host ? "https://" + host : "";
  const coolify = method === "Coolify";
  useEffect(() => {
    try {
      if (server)
        localStorage.setItem(
          setupKey,
          JSON.stringify({ server, method, step }),
        );
      else clearSetup();
    } catch {}
  }, [server, method, step]);
  return (
    <section className="hostGuide">
      <div className="row wrap">
        <strong className="grow">Host a team server</strong>
        <div role="group" aria-label="Hosting method" className="seg row">
          {["Coolify", "Docker Compose"].map((label) => (
            <button
              type="button"
              key={label}
              aria-pressed={method === label}
              onClick={() => {
                choose(label);
                go(0);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <p>
        One server can host all your projects. Everyone you invite can see and
        update them. You choose which projects to share.
      </p>
      <label>
        Server domain
        <input
          placeholder="sync.example.org"
          autoCapitalize="none"
          spellCheck={false}
          autoComplete="off"
          value={domain}
          onChange={(e) => {
            set(e.target.value);
            go(0);
          }}
        />
      </label>
      {domain && !host && (
        <small role="alert">
          Use a domain such as sync.example.org. Leave out paths, ports,
          credentials and invitation codes. Use punycode for international
          domains.
        </small>
      )}
      {server && (
        <>
          <div role="group" className="setupStages" aria-label="Setup steps">
            {["Install", "Connect domain", "Verify"].map((item, i) => (
              <button
                type="button"
                key={item}
                aria-current={step === i ? "step" : undefined}
                onClick={() => go(i)}
              >
                {i + 1}. {item}
              </button>
            ))}
          </div>
          {step === 0 && APP_VERSION !== release && (
            <small>
              This preview uses the compatible stable server {tag}. Check the
              deployed version before signing in.
            </small>
          )}
          {step === 0 &&
            (coolify ? (
              <div>
                <strong>Create a Compose application</strong>
                <p>
                  Use Docker Compose with base directory / and only
                  /compose.yaml. Select the release tag as the Git source. If
                  your host cannot pin a tag, use the Docker Compose
                  instructions instead.
                </p>
                <Snippet name="repository address" text={repository} />
                <div className="setupValues">
                  <div>
                    Git tag
                    <Snippet name="release tag" text={tag} />
                  </div>
                  <div>
                    Build variable
                    <Snippet
                      name="build variable"
                      text={"SHED_VERSION=" + release}
                    />
                  </div>
                </div>

                <strong>Set the owner key</strong>
                <p>
                  Run <code>openssl rand -hex 32</code> in a private shell. Save
                  the result in your password manager. Set it as the private
                  runtime variable <code>SHED_OWNER_KEY</code>. Never set a
                  build argument. Keep the same key and volume on redeploy.
                </p>
              </div>
            ) : (
              <div>
                <strong>Install on a new Linux server</strong>
                <p>
                  Use a private Linux shell with Docker Compose, Git, curl, ss
                  and OpenSSL. Run once in a directory without a shed-tool
                  folder. For existing servers, use the backup and upgrade guide
                  below.
                </p>

                <Snippet name="setup commands" text={compose} />
                <p>
                  Keep the generated key from shed-tool/.shed-sync/docker/owner
                  private. Back up the data volume and this key separately.
                </p>
                <details>
                  <summary>Resume after a build failure</summary>
                  <p>
                    If only a shed-setup folder exists, keep it private and
                    repeat installation. Otherwise use this command from the
                    original directory to reuse your key and release.
                  </p>
                  <Snippet name="resume commands" text={resumeServer} />
                </details>
                <details>
                  <summary>Backup and upgrade guide</summary>
                  <Snippet name="guide link" text={dockerGuide} />
                </details>
              </div>
            ))}
          {step === 1 &&
            (coolify ? (
              <div>
                <strong>Set the domain for the sync service</strong>
                <p>
                  Point DNS to the server. Coolify uses 4320 internally. Leave
                  host ports empty and keep the volume at /data. Deploy after
                  setting this domain.
                </p>
                <Snippet name="Coolify domain" text={server + ":4320"} />
              </div>
            ) : (
              <div>
                <strong>Route HTTPS to the server</strong>
                <p>
                  Point DNS to this host, allow ports 80 and 443 to reach Caddy
                  and keep 4320 private. Add this site to the Caddyfile on the
                  same host, then reload Caddy.
                </p>
                <Snippet
                  name="Caddy site"
                  text={host + " {\n    reverse_proxy 127.0.0.1:4320\n}"}
                />
              </div>
            ))}
          {step < 2 ? (
            <div className="row">
              <button
                className="primary"
                type="button"
                onClick={() => go(step + 1)}
              >
                {step === 0 ? "Set up domain" : "Check server"}
              </button>
            </div>
          ) : (
            <section className="hostCheck" key={server + method}>
              <div className="row">
                <strong>{server}</strong>
              </div>
              <small>
                Use only a trusted proxy. Check that HTTPS also protects the
                connection from Cloudflare to your host before sending a key.
              </small>
              <VersionCheck address={server} directory onCheck={() => {}}>
                <small>
                  Use the private owner key as the API key. Keep it out of team
                  messages.
                </small>
                <button
                  type="button"
                  className="primary"
                  onClick={() => connect({ server, method })}
                >
                  Continue to sign-in
                </button>
              </VersionCheck>
            </section>
          )}
        </>
      )}
    </section>
  );
}
