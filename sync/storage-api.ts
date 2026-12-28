export type Backend = "local" | "remote";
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
