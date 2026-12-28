import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { isText } from "./protocol";
import type { StorageConfig, Bucket } from "./storage-api";

export function parseBucket(input: StorageConfig, allowLoopback = false) {
  if (
    !isText(input?.endpoint, 512) ||
    !isText(input.bucket, 63) ||
    !/^[a-z0-9][a-z0-9.-]+[a-z0-9]$/.test(input.bucket) ||
    input.bucket.includes("..") ||
    !isText(input.region, 64) ||
    !/^[a-z0-9-]+$/.test(input.region) ||
    !isText(input.accessKeyId, 256) ||
    !/^[a-zA-Z0-9_-]+$/.test(input.accessKeyId) ||
    !isText(input.secretAccessKey, 512) ||
    !/^[\x21-\x7e]+$/.test(input.secretAccessKey)
  )
    throw Error("Invalid bucket configuration.");
  const u = new URL(input.endpoint);
  if (
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    u.pathname !== "/" ||
    (u.protocol !== "https:" &&
      !(
        allowLoopback &&
        u.protocol === "http:" &&
        ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname)
      ))
  )
    throw Error("Invalid S3 endpoint.");
  return {
    remote: {
      endpoint: u.origin,
      bucket: input.bucket,
      region: input.region,
      accessKeyId: input.accessKeyId,
    },
    secret: input.secretAccessKey,
  };
}

export function bucketSecrets(root: string, project: string) {
  const keyFile = join(root, "storage.key");
  const aad = ({ endpoint, bucket, region, accessKeyId }: Bucket) =>
    Buffer.from(
      JSON.stringify([project, endpoint, bucket, region, accessKeyId]),
    );
  return {
    seal(bucket: Bucket, secret: string) {
      if (!existsSync(keyFile))
        writeFileSync(keyFile, randomBytes(32), {
          mode: 0o600,
          flag: "wx",
          flush: true,
        });
      const nonce = randomBytes(12);
      const cipher = createCipheriv(
        "aes-256-gcm",
        readFileSync(keyFile),
        nonce,
      );
      cipher.setAAD(aad(bucket));
      const data = Buffer.concat([
        cipher.update(secret, "utf8"),
        cipher.final(),
      ]);
      return Buffer.concat([nonce, cipher.getAuthTag(), data]).toString(
        "base64",
      );
    },
    open(bucket: Bucket, sealed: string) {
      const data = Buffer.from(sealed, "base64");
      const cipher = createDecipheriv(
        "aes-256-gcm",
        readFileSync(keyFile),
        data.subarray(0, 12),
      );
      cipher.setAAD(aad(bucket));
      cipher.setAuthTag(data.subarray(12, 28));
      return Buffer.concat([
        cipher.update(data.subarray(28)),
        cipher.final(),
      ]).toString("utf8");
    },
  };
}
