import { useEffect, useState, type ReactNode } from "react";

export function ProfileLock({ children }: { children: ReactNode }) {
  const [state, setState] = useState<"opening" | "waiting" | "ready" | "error">(
    "opening",
  );
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(() => setState("waiting"), 250);
    async function acquire() {
      try {
        await navigator.locks.request("shed-profile", { signal }, async () => {
          if (signal.aborted) return;
          clearTimeout(timer);
          setState("ready");
          await new Promise<void>((release) =>
            signal.addEventListener("abort", () => release(), { once: true }),
          );
        });
      } catch {
        clearTimeout(timer);
        if (!signal.aborted) setState("error");
      }
    }
    void acquire();
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, []);
  if (state === "ready") return children;
  if (state === "opening") return null;
  return (
    <section className="welcome" role="status">
      <img src="/shed.svg" alt="" width="58" />
      {state === "waiting" ? (
        <>
          <h1>Shed is already open</h1>
          <p>
            Use the other window to keep working. This window will open
            automatically when you close it.
          </p>
        </>
      ) : (
        <>
          <h1>Unable to open this profile safely</h1>
          <p>
            Shed needs Web Locks to protect your saved work. Update your webview
            and try again.
          </p>
          <button className="primary" onClick={() => location.reload()}>
            Try again
          </button>
        </>
      )}
    </section>
  );
}
