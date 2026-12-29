import { version } from "../src-tauri/tauri.conf.json";
import { BUILD } from "./release";

export const APP_VERSION = BUILD === "local" ? version + "+local" : BUILD;
export const PROTOCOL = 1;
export const MIN_PROTOCOL = 1;
export type VersionInfo = {
  release: string;
  protocol: number;
  minimum: number;
};
export const VERSION: VersionInfo = {
  release: APP_VERSION,
  protocol: PROTOCOL,
  minimum: MIN_PROTOCOL,
};
export const clientHeaders = {
  "X-Shed-Version": APP_VERSION,
  "X-Shed-Protocol": String(PROTOCOL),
};
export const serverHeaders = {
  ...clientHeaders,
  "X-Shed-Min-Protocol": String(MIN_PROTOCOL),
};
export const validRelease = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/.test(value) &&
  value.length <= 100;
export const validProtocol = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value > 0 &&
  value <= 65535;
export function validVersion(value: unknown): value is VersionInfo {
  const x = value as VersionInfo;
  return (
    validRelease(x?.release) &&
    validProtocol(x.protocol) &&
    validProtocol(x.minimum) &&
    x.minimum <= x.protocol
  );
}
export function compatible(server: VersionInfo, protocol = PROTOCOL) {
  return (
    validVersion(server) &&
    validProtocol(protocol) &&
    protocol >= server.minimum &&
    protocol <= server.protocol
  );
}
const range = (info: VersionInfo) =>
  info.minimum === info.protocol
    ? String(info.protocol)
    : info.minimum + "-" + info.protocol;
export function describeVersion(info?: VersionInfo) {
  const local = "Shed " + APP_VERSION + " / protocol " + PROTOCOL;
  if (!info) return local;
  return (
    local +
    " / Server " +
    info.release +
    " / " +
    (compatible(info) ? "Compatible" : "Incompatible") +
    " (protocol " +
    range(info) +
    ")"
  );
}
export function incompatibility(server?: VersionInfo, protocol = PROTOCOL) {
  if (!server || !validVersion(server))
    return "Server version unavailable. Update Shed sync and check proxy headers.";
  return (
    "Protocol mismatch. " +
    (protocol < server.minimum
      ? "Update this client."
      : "Update the sync server.") +
    " Server " +
    server.release +
    " supports protocol " +
    range(server) +
    ", client uses " +
    protocol +
    "."
  );
}
export function serverVersion(headers: Headers): VersionInfo | undefined {
  const info = {
    release: headers.get("X-Shed-Version"),
    protocol: Number(headers.get("X-Shed-Protocol")),
    minimum: Number(headers.get("X-Shed-Min-Protocol")),
  };
  return validVersion(info) ? info : undefined;
}
export function versionProblem(status: number, same = false) {
  const code = "HTTP " + status;
  if (status >= 300 && status < 400)
    return same
      ? "Redirect loop (" +
          code +
          "). Check HTTPS rules. If Cloudflare uses Flexible, install a valid origin certificate and set Full (strict) in a rule for this hostname only. Keep keys private until origin TLS is verified."
      : "The server redirected the version check (" +
          code +
          "). Use the final HTTPS address and check proxy login rules.";
  if (status === 200)
    return "The host responds, but Shed cannot read the version. Check CORS, allowed origins and proxy access rules.";
  if (status === 401 || status === 403)
    return (
      "Access blocked (" +
      code +
      "). The public /v1/version check must work without a key. Check proxy access rules and the Shed sync version."
    );
  if (status === 404 || status === 405)
    return (
      "Version endpoint missing (" +
      code +
      "). Enter the server address without /v1/version. Check proxy routing and update older sync servers."
    );
  if (status === 429)
    return "Too many checks (" + code + "). Wait a minute before trying again.";
  if (status === 525 || status === 526)
    return (
      "Origin TLS failed (" +
      code +
      "). Check the origin HTTPS listener and its certificate for this domain."
    );
  if (status >= 500)
    return (
      "Sync unavailable (" +
      code +
      "). Check the service is running and the proxy points to its internal port (default 4320)."
    );
  return (
    "Version check returned " +
    code +
    ". Check the server address and proxy rules."
  );
}
