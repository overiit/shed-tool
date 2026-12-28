export type Pending =
  { type: "event"; body: string } | { type: "file"; id: string; blob: Blob };
type Row = Pending & { seq: number; scope: string };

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
}
