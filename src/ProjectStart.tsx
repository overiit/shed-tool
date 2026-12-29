import { useState, type ReactNode } from "react";
import { Link2, Server, Eye, EyeOff } from "lucide-react";
import { parseInvite } from "./hosts";

export type Invitation = NonNullable<ReturnType<typeof parseInvite>>;

export function ProjectStart({
  children,
  connect,
}: {
  children: ReactNode;
  connect: (link?: Invitation) => void;
}) {
  const [problem, fail] = useState("");
  const [draft, setDraft] = useState("");
  const [visible, reveal] = useState(false);
  function accept(text: string) {
    fail("");
    try {
      const link = parseInvite(text);
      if (link) {
        setDraft("");
        reveal(false);
        connect(link);
        return;
      }
    } catch {}
    fail(
      "Paste the full invitation link. For a server address or key, use Server projects.",
    );
  }
  return (
    <section
      className="welcome projectStart"
      onPasteCapture={(e) => {
        const value = e.clipboardData.getData("text/plain").trim();
        if (value.includes("#invite=")) {
          e.preventDefault();
          accept(value);
        }
      }}
    >
      <header className="row">
        <img src="/shed.svg" width="38" alt="" />
        <h1 className="grow">Open a project</h1>
        <button onClick={() => connect()}>
          <Server />
          Server projects
        </button>
      </header>
      <form
        className="joinProject row"
        onSubmit={(e) => {
          e.preventDefault();
          accept(draft);
        }}
      >
        <div className="row grow">
          <Link2 />
          <input
            autoFocus
            aria-label="Team invitation link"
            autoComplete="off"
            spellCheck={false}
            type={visible ? "text" : "password"}
            placeholder="Paste a team invitation link"
            value={draft}
            onChange={(e) => {
              fail("");
              setDraft(e.target.value);
            }}
          />
          {!!draft && (
            <button
              type="button"
              aria-label={visible ? "Hide invitation" : "Show invitation"}
              onClick={() => reveal(!visible)}
            >
              {visible ? <EyeOff /> : <Eye />}
            </button>
          )}
        </div>
        <button className={draft ? "primary" : "outline"}>Join team</button>
      </form>
      {problem && <p role="alert">{problem}</p>}
      {children}
    </section>
  );
}
