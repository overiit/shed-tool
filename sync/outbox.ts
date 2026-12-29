export type Pending =
  { type: "event"; body: string } | { type: "file"; id: string; blob: Blob };
type Row = Pending & { seq: number; scope: string; reason?: string };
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
      const req = indexedDB.open("shed-sync-outbox", 1);
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore("outbox", {
          keyPath: "seq",
          autoIncrement: true,
        });
        store.createIndex("scope", "scope");
      };
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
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
  run: (store: IDBObjectStore) => IDBRequest<T>,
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
    return transaction("readwrite", (store) =>
      store.add({ ...item, scope: this.scope }),
    );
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
  remove(seq: number) {
    return transaction("readwrite", (store) => store.delete(seq));
  }
  private get quarantine() {
    return "failed:" + this.scope;
  }
  reject(row: Row, reason: string) {
    return transaction("readwrite", (store) =>
      store.put({
        ...row,
        scope: this.quarantine,
        reason: reason.slice(0, 200),
      }),
    );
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
    await transaction("readwrite", (store) => {
      const request = store.get(seq);
      request.onsuccess = () => {
        const row: Row = request.result;
        if (row?.scope !== this.quarantine) return;
        if (retry) store.put({ ...row, scope: this.scope, reason: undefined });
        else store.delete(seq);
      };
      return request;
    });
  }
}
