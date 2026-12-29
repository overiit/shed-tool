import type { Database } from "bun:sqlite";
import { AwsClient } from "aws4fetch";
import { createHash } from "node:crypto";
import { isFileId, MAX_FILE } from "./protocol";
import type { Bucket } from "./storage-api";
import { parseBucket } from "./storage-secrets";

export function projectHistory(
  index: Database,
  history: Database,
  project: string,
) {
  const hasFile = index.query(
    "SELECT 1 FROM project_files WHERE project_id=? AND id=?",
  );
  let events = 0;
  for (const { raw, id, seq } of history
    .query<{ raw: string; id: string; seq: number }, []>(
      "SELECT seq,id,raw FROM events",
    )
    .iterate()) {
    let event;
    try {
      event = JSON.parse(raw);
      if (event?.id !== id || typeof event.kind !== "string") throw Error();
    } catch {
      throw Error("Unreadable event " + seq + " in project " + project + ".");
    }
    events++;
    const { kind } = event;
    const legacy = kind === "investigation" || kind === "proposal";
    if (legacy && event.payload?.files === undefined) continue;
    if (kind === "entry" || kind === "message" || legacy) {
      if (!Array.isArray(event.payload?.files))
        throw Error(
          "Invalid attachment list in project " +
            project +
            " at event " +
            seq +
            ".",
        );
      for (const file of event.payload.files) {
        if (
          !file ||
          typeof file !== "object" ||
          (file.hash !== undefined &&
            (typeof file.hash !== "string" ||
              !isFileId(file.hash) ||
              !hasFile.get(project, file.hash)))
        )
          throw Error(
            "A shared attachment is absent from the file index for project " +
              project +
              " at event " +
              seq +
              ".",
          );
      }
    }
  }
  return events;
}

export type ObjectSource = { directory: string } | { remote: true };
type FileCheck = (id: string, size: number) => Promise<void>;

function bucketReader(bucket: Bucket, prefix: string): FileCheck {
  const env = process.env;
  let config;
  try {
    config = parseBucket(
      {
        endpoint: env.SHED_ENDPOINT || "",
        region: env.SHED_REGION || "auto",
        bucket: env.SHED_BUCKET || "",
        accessKeyId: env.SHED_ACCESS_KEY_ID || "",
        secretAccessKey: env.SHED_SECRET_ACCESS_KEY || "",
      },
      env.SHED_ALLOW_LOCAL_S3 === "1",
    );
  } catch {
    throw Error(
      "Set SHED_ENDPOINT, SHED_BUCKET, SHED_REGION and read-only SHED_ACCESS_KEY_ID and SHED_SECRET_ACCESS_KEY for this check.",
    );
  }
  const { endpoint, region, bucket: name, accessKeyId } = config.remote;
  if (
    bucket?.endpoint !== endpoint ||
    bucket.bucket !== name ||
    bucket.region !== region
  )
    throw Error(
      "The endpoint, bucket or region does not match the backup. No requests sent.",
    );
  const signer = new AwsClient({
    accessKeyId,
    secretAccessKey: config.secret,
    region,
    service: "s3",
  });
  return async (id, size) => {
    const key = prefix + id;
    const hash = createHash("sha256");
    let bytes = 0;
    let status = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      for (let attempt = 0; ; attempt++) {
        status = 0;
        const controller = new AbortController();
        const timeout = () => setTimeout(() => controller.abort(), 120000);
        timer = timeout();
        const signed = await signer.sign(endpoint + "/" + name + "/" + key, {
          method: "GET",
        });
        const res = await fetch(signed, {
          redirect: "error",
          signal: controller.signal,
          decompress: false,
        });
        status = res.status;
        if (status !== 200) {
          await res.body?.cancel();
          if (attempt === 0 && (status === 429 || status >= 500)) {
            clearTimeout(timer);
            await Bun.sleep(500);
            continue;
          }
          throw Error();
        }
        if (!res.body) break;
        const reader = res.body.getReader();
        try {
          for (;;) {
            clearTimeout(timer);
            timer = timeout();
            const { value, done } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > size) break;
            hash.update(value);
          }
        } finally {
          await reader.cancel().catch(() => {});
        }
        break;
      }
    } catch {
      throw Error(
        "Cannot read " +
          key +
          (status >= 400 ? " (HTTP " + status + ")" : "") +
          ". Check the object, permissions and endpoint.",
      );
    } finally {
      clearTimeout(timer);
    }
    if (bytes !== size || hash.digest("hex") !== id)
      throw Error("Object size or checksum mismatch: " + key);
  };
}

export async function checkObjects(
  db: Database,
  source: ObjectSource,
  offline: (directory: string, project: string) => FileCheck,
) {
  const root = db
    .query<{ id: string }, []>("SELECT id FROM project ORDER BY rowid LIMIT 1")
    .get()?.id;
  const settings = JSON.parse(
    db
      .query<{ settings: string }, []>(
        "SELECT settings FROM storage WHERE singleton=1",
      )
      .get()?.settings ?? "null",
  );
  if (!root || !/^[a-f0-9-]{36}$/.test(root) || settings?.active !== "remote")
    throw Error("Object checks require an S3/R2 backup.");
  const prefix = "shed/" + root + "/";
  const remote = "remote" in source;
  const check = remote
    ? bucketReader(settings.remote, prefix)
    : offline(source.directory, root);
  let count = 0,
    bytes = 0;
  for (const row of db
    .query<{ id: string; size: number }, []>(
      "SELECT id,size FROM files ORDER BY id",
    )
    .iterate()) {
    if (
      !isFileId(row.id) ||
      !Number.isSafeInteger(row.size) ||
      row.size < 0 ||
      row.size > MAX_FILE
    )
      throw Error("Invalid object in backup.");
    await check(row.id, row.size);
    bytes += row.size;
    if (++count % 100 === 0) console.log("Checked " + count + " objects...");
  }
  console.log(
    (remote ? "Bucket" : "Bucket copy") +
      " objects verified: " +
      count +
      " (" +
      bytes +
      " bytes).",
  );
  if (!count)
    console.warn("No objects to check. Bucket access was not tested.");
}
