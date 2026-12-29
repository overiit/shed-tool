export type Backend = "local" | "remote";
export type Volume = { free: number; total: number };
export type Capacity = { database: Volume | null; files?: Volume | null };
export type Breakdown = {
  attachments: number;
  builds: number;
  shared: number;
  other: number;
};
export type StorageUsage = {
  objects: number | null;
  databases: number | null;
  indexed: Breakdown | null;
  checked: number;
};
export type Bucket = {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
};
export type StorageConfig = Bucket & { secretAccessKey: string };
export type Migration = {
  state: "idle" | "copying" | "complete" | "failed" | "cancelled";
  target?: Backend;
  copied: number;
  total: number;
};
export type StorageStatus = {
  capacity?: Capacity;
  active: Backend;
  remote?: Bucket;
  connected: boolean;
  managedByServer: boolean;
  configuredBy?: "client" | "environment";
  verifying: boolean;
  migration: Migration;
  count: number;
  bytes: number;
};
