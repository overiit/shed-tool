import { useEffect, useRef, useId } from "react";
import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  SphereGeometry,
} from "three";
import { Model } from "./model";

const colors = [
  "#e9b46b",
  "#9ebfdf",
  "#95c5a5",
  "#d49584",
  "#ae9dcc",
  "#b4c8cc",
];
const format = new Intl.NumberFormat(undefined, {
  maximumSignificantDigits: 5,
});
const value = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && Math.abs(n) < 1e12;
const label = (s: unknown): s is string =>
  typeof s === "string" && s.length <= 100;
const color = (s: unknown, index: number) =>
  typeof s === "string" && /^#[a-f0-9]{6}$/i.test(s)
    ? s
    : colors[index % colors.length];
const vector = (v: unknown, n = 3): v is number[] =>
  Array.isArray(v) && v.length === n && v.every(value);
type Spec = Record<string, unknown>;
const objects = (list: unknown): list is Spec[] =>
  Array.isArray(list) &&
  list.length > 0 &&
  list.length <= 128 &&
  list.every((o) => o && typeof o === "object");

function Chart({ spec }: { spec: Spec }) {
  const { labels, values, type } = spec;
  if (
    !Array.isArray(labels) ||
    !labels.length ||
    labels.length > 100 ||
    !labels.every(label) ||
    !vector(values, labels.length)
  )
    return null;
  const pie = type === "pie";
  const sum = values.reduce((a, b) => a + b, 0);
  if (pie && (!sum || values.some((v) => v < 0))) return null;
  const max = Math.max(0, ...values) || 1,
    min = Math.min(0, ...values);
  const y = (n: number) => 200 - (172 * (n - min)) / (max - min);
  const step = 536 / values.length,
    x = (i: number) => 66 + step * (i + 0.5);
  let total = 0;
  return (
    <div className="replyChart">
      <svg
        role="img"
        aria-label={label(spec.title) ? spec.title : "Chart"}
        viewBox="0 0 620 236"
      >
        {pie ? (
          <>
            {values.map((n, i) => {
              const start = total;
              total += (n / sum) * 100;
              return (
                <circle
                  key={i}
                  cx="310"
                  cy="118"
                  r="85"
                  fill="none"
                  stroke={color(null, i)}
                  strokeWidth="50"
                  pathLength="100"
                  strokeDasharray={(n / sum) * 100 + " 100"}
                  strokeDashoffset={-start}
                  transform="rotate(-90 310 118)"
                >
                  <title>
                    {labels[i]}: {n}
                  </title>
                </circle>
              );
            })}
            <text textAnchor="middle" x="310" y="123">
              {format.format(sum)}
            </text>
          </>
        ) : (
          <>
            {Array.from(new Set([min, 0, max, (max + min) / 2])).map((n) => (
              <g key={n}>
                <text x="58" y={y(n) + 4} textAnchor="end">
                  {format.format(n)}
                </text>
                <line
                  x1="66"
                  x2="605"
                  y1={y(n)}
                  y2={y(n)}
                  stroke="currentColor"
                  opacity={n === 0 ? 0.45 : 0.15}
                />
              </g>
            ))}
            {type === "line" && (
              <polyline
                fill="none"
                stroke={colors[0]}
                strokeWidth="3"
                points={values.map((n, i) => x(i) + "," + y(n)).join(" ")}
              />
            )}
            {values.map((n, i) => (
              <g key={i}>
                <title>
                  {labels[i]}: {n}
                </title>
                {type === "line" ? (
                  <circle cx={x(i)} cy={y(n)} r="4" fill={colors[0]} />
                ) : (
                  <rect
                    x={x(i) - step * 0.32}
                    width={step * 0.64}
                    y={Math.min(y(n), y(0))}
                    height={Math.max(1, Math.abs(y(n) - y(0)))}
                    rx="2"
                    fill={colors[1]}
                  />
                )}
                {i % Math.ceil(labels.length / 8) === 0 && (
                  <text x={x(i)} textAnchor="middle" y="222">
                    {labels[i].slice(0, 9)}
                  </text>
                )}
              </g>
            ))}
          </>
        )}
      </svg>
      <details open={pie}>
        <summary>Data ({values.length})</summary>
        {labels.map((s, i) => (
          <div key={i} className="row">
            {pie && <i style={{ background: color(null, i) }} />}
            <span className="grow">{s}</span>
            <b>{format.format(values[i])}</b>
          </div>
        ))}
      </details>
    </div>
  );
}

function Graph({ spec }: { spec: Spec }) {
  const key = useId();
  const { nodes, edges } = spec;
  if (
    !Array.isArray(nodes) ||
    !nodes.every(label) ||
    !nodes.length ||
    nodes.length > 32 ||
    !Array.isArray(edges) ||
    edges.length > 100 ||
    !edges.every(
      (e) =>
        Array.isArray(e) && e.length === 2 && e.every((n) => nodes.includes(n)),
    )
  )
    return null;
  const cols = Math.min(3, nodes.length);
  const at = (i: number) => [
    309 + ((i % cols) - (cols - 1) / 2) * 202,
    36 + Math.floor(i / cols) * 86,
  ];
  return (
    <svg
      className="replyGraph"
      viewBox={"0 0 620 " + Math.ceil(nodes.length / cols) * 86}
      role="img"
      aria-label={label(spec.title) ? spec.title : "Connections"}
    >
      <defs>
        <marker
          id={key}
          viewBox="0 0 10 10"
          refX="10"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M0 0L10 5L0 10z" fill={colors[0]} />
        </marker>
      </defs>
      {edges.map(([a, b], i) => {
        const [x, y] = at(nodes.indexOf(a)),
          [u, v] = at(nodes.indexOf(b));
        const k = Math.max(Math.abs(x - u) / 80, Math.abs(y - v) / 21);
        return (
          k > 0 && (
            <line
              key={i}
              x1={x}
              y1={y}
              x2={u + (x - u) / k}
              y2={v + (y - v) / k}
              stroke={colors[0]}
              strokeWidth="2"
              markerEnd={"url(#" + key + ")"}
            >
              <title>
                {a} to {b}
              </title>
            </line>
          )
        );
      })}
      {nodes.map((name, i) => {
        const [x, y] = at(i);
        return (
          <g key={i}>
            <title>{name}</title>
            <rect
              x={x - 80}
              y={y - 21}
              rx="6"
              width="160"
              height="42"
              stroke={colors[1]}
              fill="#252729"
            />
            <text x={x} y={y + 5} textAnchor="middle">
              {name.slice(0, 20)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function Drawing({ shapes }: { shapes: Spec[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, 640, 360);
    shapes.forEach(({ type, x, y, w, h, r, text, color: c }, i) => {
      if (!value(x) || !value(y)) return;
      ctx.fillStyle = ctx.strokeStyle = color(c, i);
      ctx.lineWidth = 2;
      if (type === "rect" && value(w) && value(h)) ctx.fillRect(x, y, w, h);
      if (type === "circle" && value(r) && r > 0) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      if (type === "line" && value(w) && value(h)) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + w, y + h);
        ctx.stroke();
      }
      if (type === "text" && label(text)) {
        ctx.font = "16px system-ui";
        ctx.fillText(text, x, y);
      }
    });
  }, [shapes]);
  return <canvas aria-label="Drawing" ref={ref} width={1280} height={720} />;
}

function scene(objects: Spec[]) {
  const group = new Group();
  objects.forEach(({ type, size, position, rotation, color: c, name }, i) => {
    const shape =
      type === "sphere"
        ? new SphereGeometry(0.5)
        : type === "cylinder"
          ? new CylinderGeometry(0.5, 0.5, 1, 24)
          : new BoxGeometry();
    const mesh = new Mesh(
      shape,
      new MeshStandardMaterial({ color: color(c, i) }),
    );
    if (label(name)) mesh.name = name;
    if (vector(size)) mesh.scale.fromArray(size);
    if (vector(position)) mesh.position.fromArray(position);
    if (vector(rotation))
      mesh.rotation.set(rotation[0], rotation[1], rotation[2]);
    group.add(mesh);
  });
  return group;
}

export function Visual({ kind, spec }: { kind: string; spec: Spec }) {
  const entries = spec.objects;
  return (
    <figure className="replyVisual">
      {label(spec.title) && <figcaption>{spec.title}</figcaption>}
      {kind === "chart" ? (
        <Chart spec={spec} />
      ) : kind === "graph" ? (
        <Graph spec={spec} />
      ) : objects(entries) ? (
        kind === "scene" ? (
          <Model build={() => scene(entries)} />
        ) : (
          <Drawing shapes={entries} />
        )
      ) : null}
    </figure>
  );
}
