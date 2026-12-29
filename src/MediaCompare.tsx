import { useEffect, useRef, useState } from "react";
import {
  Pause,
  Play,
  Paperclip,
  RotateCcw,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Waveform, type Attachment } from "./media";

const clock = (n: number) =>
  Math.floor(n / 60) +
  ":" +
  ((Math.floor(n * 100) % 6000) / 100).toFixed(2).padStart(5, "0");

type Version = {
  title: string;
  item: Attachment;
};
type Clip = {
  duration: number;
  size: string;
  element: HTMLMediaElement;
  preview: Attachment;
};

export function MediaCompare({
  before,
  after,
  video,
  attach,
}: {
  before: Version;
  after: Version;
  video: boolean;
  attach: (item: Attachment) => void;
}) {
  const versions = [before, after];
  const refs = useRef<(HTMLMediaElement | null)[]>([]);
  const [clips, loaded] = useState<Clip[]>([]);
  const [time, display] = useState(0);
  const [playing, showPlaying] = useState(false);
  const [selected, select] = useState<number | null>(1);
  const [error, fail] = useState("");
  const tick = useRef(0);
  const active = useRef(0);
  const playingNow = useRef(false);
  const duration = Math.max(clips[0]?.duration || 0, clips[1]?.duration || 0);
  const ready = clips.filter(Boolean).length === 2 && !error;
  const leader = clips.find((c) => c?.duration === duration);

  function stop() {
    active.current++;
    cancelAnimationFrame(tick.current);
    playingNow.current = false;
    showPlaying(false);
    refs.current.forEach((m) => m?.pause());
    if (leader) display(leader.element.currentTime);
  }

  useEffect(() => {
    const cleanup = versions.map(({ item, title }, i) => {
      const el = refs.current[i]!;
      const url = URL.createObjectURL(item.file!);
      el.muted = i !== 1;
      let inspecting = false;
      const timeout = window.setTimeout(unsupported, 15000);
      function unsupported() {
        clearTimeout(timeout);
        stop();
        fail(
          "Cannot play " +
            title +
            " here. Try separate controls or another format.",
        );
      }
      function metadata() {
        if (el.duration === Infinity && !inspecting) {
          inspecting = true;
          el.addEventListener("seeked", metadata, { once: true });
          el.currentTime = Number.MAX_SAFE_INTEGER;
          return;
        }
        if (!Number.isFinite(el.duration) || el.duration <= 0)
          return unsupported();
        if (inspecting) el.currentTime = 0;
        clearTimeout(timeout);
        const size =
          el instanceof HTMLVideoElement
            ? el.videoWidth + " x " + el.videoHeight
            : "";
        loaded((previous) => {
          const next = previous.slice();
          next[i] = {
            duration: el.duration,
            size,
            element: el,
            preview: { name: item.name, file: item.file, url },
          };
          return next;
        });
      }
      el.addEventListener("loadedmetadata", metadata);
      el.addEventListener("error", unsupported);
      el.src = url;
      return () => {
        clearTimeout(timeout);
        el.removeEventListener("loadedmetadata", metadata);
        el.removeEventListener("seeked", metadata);
        el.removeEventListener("error", unsupported);
        el.pause();
        el.removeAttribute("src");
        el.load();
        URL.revokeObjectURL(url);
      };
    });
    return () => {
      active.current++;
      playingNow.current = false;
      cancelAnimationFrame(tick.current);
      cleanup.forEach((dispose) => dispose());
    };
  }, [before.item, after.item]);

  function step() {
    if (!playingNow.current || !leader) return;
    const at = leader.element.currentTime;
    display(at);
    if (leader.element.ended || leader.element.paused) return stop();
    for (const clip of clips) {
      const el = clip.element;
      if (el.seeking || clip === leader) continue;
      const target = Math.min(at, clip.duration);
      if (Math.abs(el.currentTime - target) > 0.075) el.currentTime = target;
    }
    tick.current = requestAnimationFrame(step);
  }

  function play(at: number) {
    if (!ready) return;
    const token = ++active.current;
    document.querySelectorAll("audio,video").forEach((el) => {
      if (el instanceof HTMLMediaElement && !refs.current.includes(el))
        el.pause();
    });
    playingNow.current = true;
    showPlaying(true);
    cancelAnimationFrame(tick.current);
    for (const { element, duration: end } of clips) {
      if (at >= end) continue;
      void element.play().catch(() => {
        if (token !== active.current) return;
        stop();
        fail("Playback failed. Try separate controls.");
      });
    }
    tick.current = requestAnimationFrame(step);
  }

  function seek(at: number) {
    if (!ready) return;
    const resume = playingNow.current;
    if (resume) stop();
    for (const c of clips) c.element.currentTime = Math.min(c.duration, at);
    display(at);
    if (resume && at < duration) play(at);
  }
  function listen(i: number) {
    const next = selected === i ? null : i;
    refs.current.forEach((m, index) => {
      if (m) m.muted = next !== index;
    });
    select(next);
  }
  const Tag = video ? "video" : "audio";
  return (
    <div className="pairedMedia">
      <div className="versionSides">
        {versions.map(({ item, title }, i) => {
          const c = clips[i];
          const ended = c && time >= c.duration && c.duration < duration;
          const name = i ? "working copy" : "before";
          return (
            <section key={i} aria-label={title}>
              <div className="row">
                <strong className="grow">{title}</strong>
                <button title={"Attach " + name} onClick={() => attach(item)}>
                  <Paperclip />
                </button>
              </div>
              <div className="compareTrack">
                <Tag
                  ref={(el) => {
                    refs.current[i] = el;
                  }}
                  playsInline
                  aria-label={title}
                  preload="auto"
                />
                {!video && c && c.duration <= 120 && (
                  <Waveform
                    item={c.preview}
                    audio={c.element}
                    jump={seek}
                    progress={Math.min(100, (time / c.duration) * 100)}
                    label={"Seek " + name}
                  />
                )}
                {ended && <span>Ended</span>}
              </div>
              <div className="row listenRow">
                <button
                  aria-pressed={i === selected}
                  aria-label={"Listen to " + name}
                  title={i === selected ? "Mute" : "Listen to " + name}
                  onClick={() => listen(i)}
                >
                  {i === selected ? <Volume2 /> : <VolumeX />}
                  {i === selected ? "Listening" : "Listen"}
                </button>
                <small>
                  {c && (c.size ? c.size + " / " : "") + clock(c.duration)}
                </small>
              </div>
            </section>
          );
        })}
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        <div className="transport">
          <button
            title={playing ? "Pause both" : "Play both"}
            className="outline"
            disabled={!ready}
            onClick={() => {
              if (playing) return stop();
              if (time >= duration) seek(0);
              play(time >= duration ? 0 : time);
            }}
          >
            {playing ? <Pause /> : <Play />}
          </button>
          <button
            title="Back to start"
            disabled={!ready}
            onClick={() => seek(0)}
          >
            <RotateCcw />
          </button>
          <input
            aria-label="Comparison timeline"
            type="range"
            min="0"
            max={duration}
            value={time}
            disabled={!ready}
            step=".01"
            onChange={(e) => seek(+e.target.value)}
          />
          <small>
            {ready ? clock(time) + " / " + clock(duration) : "Loading..."}
          </small>
        </div>
      )}
    </div>
  );
}
