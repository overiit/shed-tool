import { useState, useRef, useEffect } from "react";
import type { Attachment } from "./media";

export type Size = { width: number; height: number };
export const measureImage = (image: HTMLImageElement): Size => ({
  width: image.naturalWidth,
  height: image.naturalHeight,
});

export function VersionLabel({
  title,
  file,
  size,
}: {
  title: string;
  file?: Attachment;
  size?: Size;
}) {
  return (
    <div className="versionLabel row">
      <strong className="grow">{title}</strong>
      {size && (
        <small>
          {size.width} x {size.height} px
        </small>
      )}
      {file?.file && <small>{file.file.size.toLocaleString()} B</small>}
    </div>
  );
}
export function ImageCompare({
  left,
  right,
  difference,
}: {
  left: Attachment;
  right: Attachment;
  difference: boolean;
}) {
  const [percent, set] = useState(50);
  const [count, changed] = useState<number>();
  const [sizes, measure] = useState<Size[]>([]);
  const [error, fail] = useState("");
  const ref = useRef<HTMLCanvasElement>(null);
  const ready = !!sizes[0] && !!sizes[1];
  const width = ready ? Math.max(...sizes.map((s) => s.width)) : 1;
  const height = ready ? Math.max(...sizes.map((s) => s.height)) : 1;
  const scale = Math.min(1, 1800 / Math.max(width, height));
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !ready || !difference) return;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return fail("Difference view unavailable here.");
    const read = (image: HTMLImageElement) => {
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(
        image,
        0,
        0,
        image.naturalWidth * scale,
        image.naturalHeight * scale,
      );
      return context.getImageData(0, 0, canvas.width, canvas.height);
    };
    try {
      const images = canvas.parentElement!.querySelectorAll("img");
      const a = read(images[0]),
        b = read(images[1]);
      let total = 0;
      for (let i = 0; i < a.data.length; i += 4) {
        const alpha = Math.abs(a.data[i + 3] - b.data[i + 3]);
        for (let j = i; j < i + 3; j++)
          a.data[j] = Math.max(alpha, Math.abs(a.data[j] - b.data[j]));
        a.data[i + 3] = 255;
        if (a.data[i] || a.data[i + 1] || a.data[i + 2]) total++;
      }
      changed(total);
      context.putImageData(a, 0, 0);
    } catch {
      fail("Could not compare these pixels.");
    }
  }, [difference, sizes]);
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    set(
      Math.min(
        100,
        Math.max(0, Math.round(((e.clientX - rect.left) * 100) / rect.width)),
      ),
    );
  };
  return (
    <div className="imageWipe">
      <div className="versionSides">
        <VersionLabel title="Before" file={left} size={sizes[0]} />
        <VersionLabel title="Working copy" file={right} size={sizes[1]} />
      </div>
      <div className="swipeFrame">
        <div
          className="swipeBody"
          data-wipe={!difference}
          style={{
            width: "min(100%, " + (46 * width) / height + "vh)",
            aspectRatio: width + "/" + height,
          }}
          onPointerDown={(e) => {
            if (difference || e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            move(e);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e);
          }}
        >
          {[left, right].map((item, i) => (
            <div
              key={i}
              style={{
                clipPath: difference
                  ? "inset(100%)"
                  : i
                    ? "inset(0 0 0 " + percent + "%)"
                    : "inset(0 " + (100 - percent) + "% 0 0)",
              }}
            >
              <img
                alt={i ? "Working copy" : "Earlier version"}
                draggable={false}
                src={item.url}
                style={
                  ready
                    ? {
                        width: (sizes[i].width / width) * 100 + "%",
                        height: (sizes[i].height / height) * 100 + "%",
                      }
                    : {}
                }
                onLoad={(e) => {
                  const size = measureImage(e.currentTarget);
                  measure((s) => {
                    const next = s.slice();
                    next[i] = size;
                    return next;
                  });
                }}
                onError={() => fail("Cannot display this image.")}
              />
            </div>
          ))}
          {difference ? (
            <canvas
              ref={ref}
              aria-label="Pixel differences"
              width={Math.ceil(width * scale)}
              height={Math.ceil(height * scale)}
            />
          ) : (
            <i style={{ left: percent + "%" }} />
          )}
        </div>
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : difference ? (
        <small>
          {count !== undefined && count.toLocaleString() + " changed pixels. "}
          Black pixels match. Color or brightness shows changes, including
          transparency.{scale < 1 ? " Scaled preview." : ""}
        </small>
      ) : (
        <input
          aria-label="Image split"
          type="range"
          min="0"
          max="100"
          value={percent}
          onChange={(e) => set(+e.target.value)}
        />
      )}
    </div>
  );
}
