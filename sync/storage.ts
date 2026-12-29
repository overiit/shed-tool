import type { Database } from "bun:sqlite";
import { S3Client } from "bun";
import { existsSync } from "node:fs";
import { unlink } from "node:fs/promises";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { digest, localS3 } from "./local-s3";
import { bucketSecrets, parseBucket } from "./storage-secrets";
import type {
  Backend,
  Bucket,
  StorageConfig,
  StorageStatus,
  Migration,
} from "./storage-api";
import { MAX_FILE, isFileId } from "./protocol";

type State = {
  active: Backend;
  remote?: Bucket;
  sealed?: string;
  migration: Migration;
};
type RecordInfo = { id: string; size: number };
type Env = Record<string, string | undefined>;
const idle: Migration = { state: "idle", total: 0, copied: 0 };
const client = (config: StorageConfig) =>
  new S3Client({
    ...config,
    partSize: MAX_FILE + 1,
    virtualHostedStyle: false,
  });
const sameBucket = (a: Bucket, b: Bucket) =>
  a.bucket === b.bucket && a.endpoint === b.endpoint;

export async function bounded<T>(operation: Promise<T>, seconds = 120) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(Error("Storage timed out.")),
      seconds * 1000,
    );
  });
  try {
    return await Promise.race([operation, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function verified(
  s3: S3Client,
  key: string,
  expected: RecordInfo,
  signal?: AbortSignal,
) {
  if (expected.size < 0 || expected.size > MAX_FILE)
    throw Error("Invalid object size.");
  const bytes = new Uint8Array(expected.size);
  const reader = s3.file(key).stream().getReader();
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal?.addEventListener("abort", cancel, { once: true });
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes.set(value, total);
      total += value.byteLength;
    }
  } finally {
    signal?.removeEventListener("abort", cancel);
    cancel();
  }
  if (total !== expected.size || digest(bytes) !== expected.id)
    throw Error("Attachment verification failed.");
  return bytes;
}

async function probe(s3: S3Client, prefix: string) {
  const key = prefix + "probe-" + randomUUID();
  const bytes = randomBytes(32);
  await s3.write(key, bytes);
  try {
    await verified(s3, key, { id: digest(bytes), size: bytes.length });
  } finally {
    await s3.delete(key).catch(() => {});
  }
}

export function createStorage(
  db: Database,
  root: string,
  project: string,
  env: Env,
) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS storage (singleton INTEGER PRIMARY KEY CHECK(singleton=1), settings TEXT NOT NULL)",
  );
  const load = db
    .query<{ settings: string }, []>(
      "SELECT settings FROM storage WHERE singleton=1",
    )
    .get();
  const put = db.query("INSERT OR REPLACE INTO storage VALUES(1,?)");
  const next = db.query<RecordInfo, [string]>(
    "SELECT id,size FROM files WHERE id>? ORDER BY id LIMIT 1",
  );
  const totals = db.query<{ count: number; bytes: number }, []>(
    "SELECT count(*) AS count,coalesce(sum(size),0) AS bytes FROM files",
  );
  const secrets = bucketSecrets(root, project);
  const prefix = "shed/" + project + "/";
  let state: State = load
    ? JSON.parse(load.settings)
    : { active: "local", migration: idle };
  const commit = (settings: State) => {
    put.run(JSON.stringify(settings));
    state = settings;
  };
  let remote: S3Client | undefined;
  if (state.remote && state.sealed) {
    try {
      const secretAccessKey = secrets.open(state.remote, state.sealed);
      remote = client({ ...state.remote, secretAccessKey });
    } catch {}
  } else if (env.SHED_BUCKET) {
    const region = env.SHED_REGION || "auto";
    const input = {
      bucket: env.SHED_BUCKET,
      region,
      endpoint:
        env.SHED_ENDPOINT ||
        "https://s3." +
          (region === "auto" ? "us-east-1" : region) +
          ".amazonaws.com",
      accessKeyId: env.SHED_ACCESS_KEY_ID || "",
      secretAccessKey: env.SHED_SECRET_ACCESS_KEY || "",
    };
    const parsed = parseBucket(input, true);
    if (
      state.active === "remote" &&
      state.remote &&
      !sameBucket(state.remote, parsed.remote)
    )
      throw Error(
        "Restore the original storage endpoint and bucket before switching.",
      );
    remote = client(input);
    const first = next.get("");
    const wasLocal = first && existsSync(join(root, "files", first.id));
    state = {
      ...state,
      remote: parsed.remote,
      active: !load && !wasLocal ? "remote" : state.active,
    };
  }
  if (state.migration.state === "copying")
    state = { ...state, migration: { ...state.migration, state: "failed" } };
  commit(state);
  const service = localS3(root, project);
  const local = client(service.config);
  const backend = (which: Backend) => {
    if (which === "local") return local;
    if (!remote) throw Error("Reconnect storage.");
    return remote;
  };
  let verifying = false;
  let cancelled = false;
  let work: Promise<void> | undefined;
  const busy = () => verifying || !!work;
  const status = (): StorageStatus => ({
    active: state.active,
    connected: !!remote,
    managedByServer: !!env.SHED_BUCKET,
    remote: state.remote,
    configuredBy: state.remote
      ? state.sealed
        ? "client"
        : "environment"
      : undefined,
    migration: state.migration,
    verifying,
    ...totals.get()!,
  });
  async function migrate(target: Backend) {
    const to = backend(target);
    let after = "";
    try {
      while (!cancelled) {
        const row = next.get(after);
        if (!row) {
          commit({
            ...state,
            active: target,
            migration: { ...state.migration, state: "complete" },
          });
          return;
        }
        const key = prefix + row.id;
        try {
          await bounded(verified(to, key, row));
        } catch {
          if (cancelled) break;
          const data = await bounded(verified(backend(state.active), key, row));
          if (cancelled) break;
          await bounded(to.write(key, data));
          if (cancelled) break;
          await bounded(verified(to, key, row));
        }
        after = row.id;
        state.migration.copied++;
      }
      commit({
        ...state,
        migration: { ...state.migration, state: "cancelled" },
      });
    } catch {
      const failed = {
        ...state,
        migration: { ...state.migration, state: "failed" as const },
      };
      try {
        commit(failed);
      } catch {
        state = failed;
      }
    }
  }
  return {
    get name() {
      return state.active === "local" ? "Server disk" : "S3 compatible";
    },
    get busy() {
      return busy();
    },
    status,
    async removeBuildPart(id: string) {
      if (!isFileId(id) || busy()) throw Error("Storage unavailable.");
      if (state.active === "remote")
        await backend(state.active).delete(prefix + id);
      else
        await unlink(join(root, "files", id)).catch((e) => {
          if (e.code !== "ENOENT") throw e;
        });
    },
    async check() {
      await bounded(probe(backend(state.active), prefix), 10);
      return status();
    },
    read(id: string) {
      return backend(state.active).file(prefix + id);
    },
    async matches(id: string, size: number) {
      if (!isFileId(id) || busy()) return false;
      const request = new AbortController();
      try {
        await bounded(
          verified(
            backend(state.active),
            prefix + id,
            { id, size },
            request.signal,
          ),
          4,
        );
        return true;
      } catch {
        request.abort();
        return false;
      }
    },
    async write(id: string, data: Uint8Array) {
      if (busy()) throw Error("Uploads paused.");
      await bounded(backend(state.active).write(prefix + id, data));
    },
    async configure(input: StorageConfig, authorized: () => void) {
      if (busy()) return false;
      verifying = true;
      try {
        const { remote: bucket, secret } = parseBucket(
          input,
          env.SHED_ALLOW_LOCAL_S3 === "1",
        );
        if (
          state.active === "remote" &&
          state.remote &&
          !sameBucket(state.remote, bucket)
        )
          return false;
        const test = client({ ...bucket, secretAccessKey: secret });
        await bounded(probe(test, prefix), 15);
        const sample = next.get("");
        if (state.active === "remote" && sample)
          await bounded(verified(test, prefix + sample.id, sample), 20);
        authorized();
        const sealed = secrets.seal(bucket, secret);
        commit({
          active: state.active,
          remote: bucket,
          sealed,
          migration: idle,
        });
        remote = test;
        return true;
      } catch {
        return false;
      } finally {
        verifying = false;
      }
    },
    forget() {
      if (state.active !== "local" || busy() || !!env.SHED_BUCKET) return false;
      commit({ active: "local", migration: idle });
      remote = undefined;
      return true;
    },
    move(target: Backend) {
      if (
        busy() ||
        target === state.active ||
        !["local", "remote"].includes(target) ||
        (target === "remote" && !remote)
      )
        return false;
      const total = totals.get()!.count;
      commit({
        ...state,
        migration: { state: "copying", target, copied: 0, total },
      });
      cancelled = false;
      work = migrate(target).finally(() => {
        work = undefined;
      });
      return true;
    },
    cancel() {
      if (work) cancelled = true;
    },
    async close() {
      cancelled = true;
      await work;
      await service.stop();
    },
  };
}
