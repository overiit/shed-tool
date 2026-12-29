import { useState, useEffect, useContext } from "react";
import { call } from "./native";
import { EditorOpen } from "./code";

type References = {
  uses: string[];
  usedBy: string[];
  licenses: string[];
  scanned: number;
  limited: boolean;
  incomplete?: boolean;
};

export function useReferences(root: string, path?: string, revision?: string) {
  const [data, set] = useState<References>();
  const [error, fail] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    set(undefined);
    fail("");
    if (path)
      call<References>("assets", root, "related", { path })
        .then((d) => {
          if (active) set(d);
        })
        .catch((e) => {
          if (active) fail(String(e));
        });
    return () => {
      active = false;
    };
  }, [path, root, attempt, revision]);
  return {
    data,
    status: error ? (
      <div role="alert">
        <small>Could not check references. {error}</small>
        <button className="outline" onClick={() => retry((n) => n + 1)}>
          Retry
        </button>
      </div>
    ) : (
      <small role="status">Finding references...</small>
    ),
  };
}

export function ScanNote({ data }: { data: References }) {
  return (
    <small>
      Path and UID references in {data.scanned.toLocaleString()} text{" "}
      {data.scanned === 1 ? "file" : "files"}.{" "}
      {data.limited && "Scan limit reached. "}Check runtime and binary
      references separately.
    </small>
  );
}

export function AssetReferences({
  root,
  path,
  revision,
}: {
  root: string;
  path: string;
  revision: string;
}) {
  const open = useContext(EditorOpen);
  const [requested, request] = useState(false);
  const { data, status } = useReferences(
    root,
    requested ? path : undefined,
    revision,
  );
  const [limit, more] = useState(30);
  return (
    <details
      className="assetReferences"
      onToggle={(e) => request(e.currentTarget.open)}
    >
      <summary>
        Where is this used?{" "}
        <small>
          Working copy
          {data &&
            " / " +
              data.usedBy.length.toLocaleString() +
              (data.usedBy.length === 1 ? " file" : " files") +
              (data.limited ? " (partial)" : "")}
        </small>
      </summary>
      {data ? (
        <>
          {data.usedBy.length ? (
            <ul>
              {data.usedBy.slice(0, limit).map((file) => (
                <li key={file}>
                  {open ? (
                    <button
                      title={"Open in Files: " + file}
                      onClick={() => open(file)}
                    >
                      {file}
                    </button>
                  ) : (
                    file
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p>No matching references found in the files checked.</p>
          )}
          {limit < data.usedBy.length && (
            <button className="outline" onClick={() => more((n) => n + 30)}>
              Show more
            </button>
          )}
          <ScanNote data={data} />
        </>
      ) : (
        status
      )}
    </details>
  );
}
