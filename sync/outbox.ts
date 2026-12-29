export type Pending =
  { type: "event"; body: string } | { type: "file"; id: string; blob: Blob };
type Row = Pending & {
  seq: number;
  scope: string;
  reason?: string;
  retries?: number;
};
export class QueueUpgradeBlocked extends Error {}
export type FailedItem = {
  seq: number;
  title: string;
  reason: string;
  file: boolean;
  entry?: string;
  revision?: string;
};

function rejectedEntry(body: string) {
  const { kind, payload } = JSON.parse(body);
  return (kind === "entry" || kind === "proposal") && payload?.revision
    ? { entry: payload.id, revision: payload.revision }
    : {};
}

let dbPromise: Promise<IDBDatabase> | undefined;
function open() {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("shed-sync-outbox", 2);
      let blocked = false;
      req.onblocked = () => {
        blocked = true;
        reject(
          new QueueUpgradeBlocked(
            "Close older Shed windows and reconnect to update the upload queue.",
          ),
        );
      };
      req.onupgradeneeded = ({ oldVersion }) => {
        const store = oldVersion
          ? req.transaction!.objectStore("outbox")
          : req.result.createObjectStore("outbox", {
              keyPath: "seq",
              autoIncrement: true,
            });
        if (!oldVersion) store.createIndex("scope", "scope");
        store.createIndex("file", ["scope", "id"]);
      };
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        if (blocked) return db.close();
        db.onversionchange = () => {
          db.close();
          dbPromise = undefined;
        };
        resolve(db);
      };
    });
    dbPromise.catch(() => {
      dbPromise = undefined;
    });
  }
  return dbPromise;
}

async function transaction<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => { readonly result: T },
): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction("outbox", mode);
    const result = run(tx.objectStore("outbox"));
    tx.oncomplete = () => resolve(result.result);
    tx.onabort = () =>
      reject(tx.error || Error("Could not save pending changes."));
  });
}

export class Outbox {
  private scope: string;
  constructor(scope: string) {
    this.scope = scope;
  }
  enqueue(item: Pending) {
    const row = { ...item, scope: this.scope };
    if (item.type === "event")
      return transaction("readwrite", (store) => store.add(row));
    return transaction("readwrite", (store) => {
      const existing = store.index("file").getKey([this.scope, item.id]);
      existing.onsuccess = () => {
        if (existing.result === undefined) store.add(row);
      };
      return existing;
    });
  }
  async first(): Promise<Row | undefined> {
    return transaction("readonly", (store) =>
      store.index("scope").get(this.scope),
    );
  }
  count() {
    return transaction("readonly", (store) =>
      store.index("scope").count(this.scope),
    );
  }
  summary() {
    return transaction("readonly", (store) => {
      const count = store.index("scope").count(this.scope);
      const files = store
        .index("file")
        .count(IDBKeyRange.bound([this.scope], [this.scope, []]));
      return {
        get result() {
          return { pending: count.result, files: files.result };
        },
      };
    });
  }
  private updateRow(
    seq: number,
    scope: string,
    change: (store: IDBObjectStore, row: Row) => void,
    attempt?: Row,
  ) {
    return transaction("readwrite", (store) => {
      const request = store.get(seq);
      let changed = false;
      request.onsuccess = () => {
        const row: Row = request.result;
        if (row?.scope !== scope) return;
        if (attempt && attempt.retries !== row.retries) return;
        change(store, row);
        changed = true;
      };
      return {
        get result() {
          return changed;
        },
      };
    });
  }
  remove(seq: number) {
    return this.updateRow(seq, this.scope, (store) => store.delete(seq));
  }
  private get quarantine() {
    return "failed:" + this.scope;
  }
  async reject(row: Row, reason: string) {
    const moved = await this.updateRow(
      row.seq,
      this.scope,
      (store, current) => {
        store.put({
          ...current,
          scope: this.quarantine,
          reason: reason.slice(0, 200),
        });
      },
      row,
    );
    if (moved) return true;
    const current: Row | undefined = await transaction("readonly", (store) =>
      store.get(row.seq),
    );
    return current?.scope === this.quarantine;
  }
  async failed(): Promise<FailedItem[]> {
    const rows: Row[] = await transaction("readonly", (store) =>
      store.index("scope").getAll(this.quarantine, 24),
    );
    return rows.map((item) => ({
      seq: item.seq,
      file: item.type === "file",
      ...(item.type === "event" && rejectedEntry(item.body)),
      reason: item.reason || "Rejected by server",
      title:
        item.type === "file"
          ? "File " +
            item.id.slice(0, 10) +
            " (" +
            Math.ceil(item.blob.size / 1024) +
            " KiB)"
          : String(
              JSON.parse(item.body).payload?.title || "Project update",
            ).slice(0, 80),
    }));
  }
  async resolve(seq: number, retry: boolean) {
    await this.updateRow(seq, this.quarantine, (store, row) => {
      if (!retry) return store.delete(seq);
      const restored = {
        ...row,
        scope: this.scope,
        reason: undefined,
        retries: (row.retries ?? 0) + 1,
      };
      if (row.type !== "file") return store.put(restored);
      const active = store.index("file").getKey([this.scope, row.id]);
      active.onsuccess = () => {
        const current = active.result;
        if (typeof current === "number") {
          if (current < seq) return store.delete(seq);
          store.delete(current);
        }
        store.put(restored);
      };
    });
  }
}
