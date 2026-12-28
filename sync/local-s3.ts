import { AwsV4Signer } from "aws4fetch";
import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { mkdirSync, renameSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { MAX_FILE, isFileId } from "./protocol";

export const digest = (data: Uint8Array) =>
  createHash("sha256").update(data).digest("hex");

export function localS3(root: string, project: string) {
  const directory = join(root, "files");
  mkdirSync(directory, { recursive: true });
  const credentials = {
    accessKeyId: randomBytes(12).toString("hex"),
    secretAccessKey: randomBytes(32).toString("hex"),
    region: "us-east-1",
    bucket: "shed",
  };
  async function signed(req: Request) {
    const auth = req.headers.get("authorization") || "";
    const date = req.headers.get("x-amz-date") || "";
    if (!/^\d{8}T\d{6}Z$/.test(date)) return false;
    const timestamp = Date.parse(
      date.replace(
        /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/,
        "$1-$2-$3T$4:$5:$6Z",
      ),
    );
    if (
      !Number.isFinite(timestamp) ||
      Math.abs(timestamp - Date.now()) > 300000
    )
      return false;
    const content = req.headers.get("x-amz-content-sha256");
    if (!content) return false;
    const expected = await new AwsV4Signer({
      ...credentials,
      url: req.url,
      method: req.method,
      service: "s3",
      datetime: date,
      headers: { "x-amz-content-sha256": content },
    }).authHeader();
    const provided = Buffer.from(auth);
    const check = Buffer.from(expected);
    return provided.length === check.length && timingSafeEqual(provided, check);
  }
  const prefix = "/" + credentials.bucket + "/shed/" + project + "/";
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    maxRequestBodySize: MAX_FILE,
    async fetch(req) {
      const url = new URL(req.url);
      if (
        url.search ||
        !url.pathname.startsWith(prefix) ||
        !(await signed(req))
      )
        return new Response(null, { status: 403 });
      const id = url.pathname.slice(prefix.length);
      const probe = /^probe-[0-9a-f-]{36}$/.test(id);
      if (!probe && !isFileId(id)) return new Response(null, { status: 404 });
      const path = join(directory, id);
      if (probe && req.method === "DELETE") {
        unlinkSync(path);
        return new Response(null, { status: 204 });
      }
      if (req.method === "PUT") {
        const bytes = new Uint8Array(await req.arrayBuffer());
        const header = req.headers.get("x-amz-content-sha256");
        const checksum = digest(bytes);
        if (
          bytes.length > MAX_FILE ||
          (probe ? bytes.length !== 32 : checksum !== id) ||
          (header !== "UNSIGNED-PAYLOAD" && header !== checksum)
        )
          return new Response(null, { status: 400 });
        const temp = path + "." + randomUUID() + ".tmp";
        try {
          await Bun.write(temp, bytes);
          renameSync(temp, path);
        } finally {
          try {
            unlinkSync(temp);
          } catch {}
        }
        return new Response(null, { headers: { ETag: '"' + id + '"' } });
      }
      if (req.method !== "GET" && req.method !== "HEAD")
        return new Response(null, { status: 405 });
      const file = Bun.file(path);
      if (!(await file.exists())) return new Response(null, { status: 404 });
      return new Response(req.method === "HEAD" ? null : file, {
        headers: {
          "Content-Length": String(file.size),
          "Content-Type": "application/octet-stream",
          ETag: '"' + id + '"',
        },
      });
    },
    error: () => new Response(null, { status: 503 }),
  });
  return {
    config: { ...credentials, endpoint: server.url.origin },
    stop: () => server.stop(true),
  };
}
