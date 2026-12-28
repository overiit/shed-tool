import { useState } from "react";
function Value({
  label,
  data,
  level,
}: {
  label: string;
  data: unknown;
  level: number;
}) {
  if (data === null || typeof data !== "object")
    return (
      <div>
        <span>{label}</span> <code>{JSON.stringify(data)}</code>
      </div>
    );
  const pairs = Object.entries(data);
  return (
    <details open={level > 0}>
      <summary>
        {label}{" "}
        <small>
          {Array.isArray(data) ? "Array" : "Object"} ({pairs.length})
        </small>
      </summary>
      {pairs.map(([k, v]) => (
        <Value key={k} label={k} data={v} level={level - 1} />
      ))}
    </details>
  );
}
export function JsonTree({ value }: { value: unknown }) {
  const [expanded, set] = useState(false);
  return (
    <div className="dataTree">
      <button onClick={() => set(!expanded)}>
        {expanded ? "Collapse all" : "Expand all"}
      </button>
      <Value
        key={String(expanded)}
        label="JSON"
        data={value}
        level={expanded ? Infinity : 1}
      />
    </div>
  );
}
