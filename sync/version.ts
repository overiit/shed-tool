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
