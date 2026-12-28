import { localFile } from "./files";
import { useEffect, useRef, useState } from "react";
import { Camera, Clipboard, Monitor } from "lucide-react";
import { Gallery, type Attachment } from "./media";
export function Capture({
  attach,
  log,
  inbox,
}: {
  attach: (a: Attachment) => void;
  log: (q: string, a?: Attachment) => void;
  inbox: () => void;
}) {
  const [note, setNote] = useState(""),
    [total, setTotal] = useState(0),
    start = useRef(0);
  async function flag() {
    let item = frame;
    const video = ref.current;
    const time = sharing ? Math.floor((Date.now() - start.current) / 1000) : 0;
    if (sharing && video?.videoWidth) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.min(video.videoWidth, 1024);
      canvas.height = (canvas.width * video.videoHeight) / video.videoWidth;
      canvas
        .getContext("2d")!
        .drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.8),
      );
      if (!blob) {
        M("Unable to capture frame.");
        return;
      }
      item = localFile(
        new File([blob], "capture-" + time + "s.jpg", { type: "image/jpeg" }),
      );
    }
    log(
      (sharing
        ? Math.floor(time / 60) +
          ":" +
          String(time % 60).padStart(2, "0") +
          " / "
        : "") + (note.trim() || "Review this frame"),
      item,
    );
    setNote("");
    setTotal((n) => n + 1);
  }
  const ref = useRef<HTMLVideoElement>(null),
    stream = useRef<MediaStream | null>(null),
    active = useRef(true);
  const [frame, F] = useState<Attachment>(),
    [message, M] = useState(""),
    [sharing, S] = useState(false);
  function stop() {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    S(false);
  }
  function importImage(file?: File) {
    if (file?.type.startsWith("image/")) {
      stop();
      F(localFile(file));
      M("");
    }
  }
  useEffect(() => {
    active.current = true;
    const paste = (e: ClipboardEvent) => {
      if (!frame) importImage(e.clipboardData?.files[0]);
    };
    window.addEventListener("paste", paste);
    return () => {
      active.current = false;
      window.removeEventListener("paste", paste);
      stream.current?.getTracks().forEach((t) => t.stop());
    };
  }, [!!frame]);
  async function pick() {
    M("");
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      if (!active.current || !ref.current) {
        s.getTracks().forEach((t) => t.stop());
        return;
      }
      stream.current = s;
      ref.current.srcObject = s;
      s.getVideoTracks()[0].onended = () => {
        if (stream.current === s) stop();
      };
      await ref.current.play();
      start.current = Date.now();
      S(true);
    } catch {
      stop();
      M("Window capture unavailable or cancelled. Paste a screenshot instead.");
    }
  }
  function freeze() {
    const video = ref.current!;
    if (!video.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = video.videoWidth;
    c.height = video.videoHeight;
    c.getContext("2d")!.drawImage(video, 0, 0);
    stop();
    c.toBlob((blob) => {
      if (blob)
        importImage(
          new File([blob], "feedback-" + Date.now() + ".png", {
            type: "image/png",
          }),
        );
    });
  }
  return (
    <div className="capture">
      <form
        className="row ideaEntry"
        onSubmit={(e) => {
          e.preventDefault();
          flag();
        }}
      >
        <input
          aria-label="Feedback note"
          placeholder={
            sharing
              ? "Add feedback and save the current frame..."
              : "Quick idea or playtest note..."
          }
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <button
          className="outline"
          disabled={!sharing && !frame && !note.trim()}
        >
          Save to Tasks
        </button>
        <button type="button" onClick={inbox}>
          View tasks {total || ""}
        </button>
      </form>
      <small>
        {sharing ? "Save as many moments as you like while sharing. " : ""}
        Saved frames are attached to tasks.
      </small>
      {frame ? (
        <>
          <Gallery items={[frame]} attach={attach} />
          <button onClick={() => F(undefined)}>Capture another</button>
        </>
      ) : (
        <>
          <p>
            Choose an application window, tab or display. Freeze a frame to stop
            sharing and mark a spot. The source app keeps running.
          </p>
          <video ref={ref} muted playsInline hidden={!sharing} />
          <div className="row">
            {sharing ? (
              <>
                <button className="primary" onClick={freeze}>
                  <Camera />
                  Freeze frame
                </button>
                <button onClick={stop}>Stop sharing</button>
              </>
            ) : (
              <>
                <button className="primary" onClick={pick}>
                  <Monitor />
                  Choose window
                </button>
                <label className="outline row">
                  <Clipboard />
                  Import screenshot
                  <input
                    hidden
                    type="file"
                    accept="image/*"
                    onChange={(e) => importImage(e.target.files?.[0])}
                  />
                </label>
              </>
            )}
          </div>
          <p>
            {message ||
              "Or use Win + Shift + S, then paste here. Protected windows may appear black."}
          </p>
        </>
      )}
    </div>
  );
}
