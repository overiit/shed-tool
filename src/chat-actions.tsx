import { useState } from "react";
import { Check, Copy, Paperclip, Plus, TriangleAlert } from "lucide-react";

export function AttachIcon() {
  return (
    <span aria-hidden className="attachPlus">
      <Paperclip />
      <Plus />
    </span>
  );
}

export function CopyAction({ text, label }: { text: string; label: string }) {
  const [status, set] = useState<"ok" | "failed">();
  const title =
    status === "ok"
      ? "Copied"
      : status === "failed"
        ? "Copy failed. Select and copy the text manually."
        : label;
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={!text}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          set("ok");
        } catch {
          set("failed");
        }
        setTimeout(() => set(undefined), 1800);
      }}
    >
      {status === "ok" ? (
        <Check />
      ) : status === "failed" ? (
        <TriangleAlert />
      ) : (
        <Copy />
      )}
    </button>
  );
}
