import { useEffect, useRef, useState } from "react";
import { checkServer, projectUrl, VersionUnavailable } from "../sync/client";
import { describeVersion, versionProblem } from "../sync/version";
import { call } from "./native";

export async function connectionError(error: unknown) {
  if (error instanceof DOMException && error.name === "TimeoutError")
    return "The request timed out. Check the server and proxy health before trying again.";
  if (
    error instanceof TypeError &&
    !(error instanceof VersionUnavailable) &&
    /fetch|network|load failed/i.test(error.message)
  )
    return "Connection failed. Check proxy access, redirects and allowed origins for the Shed API.";
  if (!(error instanceof VersionUnavailable))
    return error instanceof Error ? error.message : String(error);
  const result = await call<{ status: number; same: boolean }>(
    "sync",
    ".",
    "diagnose",
    { url: error.url },
  ).catch(() => null);
  return result ? versionProblem(result.status, result.same) : error.message;
}

export function VersionCheck({
  address,
  directory = false,
  onCheck,
  children,
}: {
  address: string;
  directory?: boolean;
  onCheck?: () => void;
  children?: React.ReactNode;
}) {
  const [result, show] = useState<{ ok: boolean; message: string }>();
  const [busy, checking] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  async function check() {
    const { signal } = (pending.current = new AbortController());
    onCheck?.();
    checking(true);
    show(undefined);
    try {
      const info = await checkServer(
        directory ? projectUrl(address, "") : address,
        signal,
      );
      if (!signal.aborted)
        show({
          ok: true,
          message: onCheck
            ? "Shed sync " +
              info.release +
              " is compatible. Access is still unchecked."
            : describeVersion(info),
        });
    } catch (error) {
      if (signal.aborted) return;
      const reason = await connectionError(error);
      if (!signal.aborted) show({ ok: false, message: reason });
    } finally {
      if (!signal.aborted) checking(false);
    }
  }
  return (
    <div className="row wrap versionCheck">
      <small
        className="grow"
        aria-live="polite"
        data-result={result ? (result.ok ? "success" : "issue") : undefined}
      >
        {result?.message ||
          (onCheck
            ? "Checks the server without using a key or invitation."
            : describeVersion())}
      </small>
      <button
        type="button"
        className="outline"
        disabled={busy || !address.trim()}
        onClick={check}
      >
        {busy
          ? "Checking..."
          : onCheck
            ? "Check connection"
            : "Check compatibility"}
      </button>
      {result?.ok && !busy && children}
    </div>
  );
}
