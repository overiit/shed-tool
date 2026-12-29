import { useState } from "react";
import { Check, Copy } from "lucide-react";

export function Snippet({ name, text }: { name: string; text: string }) {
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
