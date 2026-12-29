import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request as upstream } from "node:http";
import { createServer, request } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";

const host = "127.0.0.1";
const domain = "sync.shed.test";
const origin = "https://tauri.localhost";
function certificate() {
  const dir = mkdtempSync(join(tmpdir(), "shed-proxy-"));
  try {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=" + domain,
        "-addext",
        "subjectAltName=DNS:" + domain,
        "-keyout",
        "key.pem",
        "-out",
        "cert.pem",
      ],
      { cwd: dir, stdio: "ignore", windowsHide: true, timeout: 15000 },
    );
    return {
      key: readFileSync(join(dir, "key.pem")),
      cert: readFileSync(join(dir, "cert.pem")),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function checkProxy({ address, release }, owner, logs) {
  assert.match(address, /^127\.0\.0\.1:[1-9]\d*$/);
  const credentials = certificate();
  const proxy = createServer(credentials, (req, res) => {
    const headers = { ...req.headers, "x-forwarded-proto": "https" };
    delete headers.connection;
    const target = upstream(
      {
        host,
        port: Number(address.split(":")[1]),
        path: req.url,
        method: req.method,
        headers,
        agent: false,
        signal: AbortSignal.timeout(12000),
      },
      (reply) => {
        reply.on("error", () => res.destroy());
        res.writeHead(reply.statusCode, reply.headers);
        reply.pipe(res);
      },
    );
    target.on("error", () => res.destroy());
    req.on("error", () => target.destroy());
    res.on("close", () => target.destroy());
    req.pipe(target);
  });
  proxy.listen(0, host);
  await once(proxy, "listening");
  const port = proxy.address().port;
  const send = async (
    path,
    {
      method = "GET",
      key,
      body,
      headers = {},
      ca = credentials.cert,
      servername = domain,
    } = {},
  ) => {
    const data =
      body === undefined
        ? undefined
        : Buffer.isBuffer(body)
          ? body
          : Buffer.from(JSON.stringify(body));
    const req = request({
      host,
      port,
      path,
      method,
      agent: false,
      ca,
      servername,
      rejectUnauthorized: true,
      signal: AbortSignal.timeout(10000),
      headers: {
        host: domain + ":" + port,
        origin,
        ...(key && { authorization: "Bearer " + key }),
        ...(data && {
          "content-type": Buffer.isBuffer(body)
            ? "application/octet-stream"
            : "application/json",
          "content-length": data.length,
        }),
        ...headers,
      },
    });
    const incoming = once(req, "response");
    req.end(data);
    const [response] = await incoming;
    assert(response.socket.authorized);
    const chunks = [];
    for await (const chunk of response) chunks.push(chunk);
    return {
      status: response.statusCode,
      headers: response.headers,
      data: Buffer.concat(chunks),
    };
  };
  try {
    await assert.rejects(send("/v1/version", { ca: [] }), {
      code: "DEPTH_ZERO_SELF_SIGNED_CERT",
    });
    await assert.rejects(
      send("/v1/version", { servername: "wrong.shed.test" }),
      { code: "ERR_TLS_CERT_ALTNAME_INVALID" },
    );
    const preflight = await send("/v1/version", {
      method: "OPTIONS",
      headers: {
        "access-control-request-method": "GET",
        "access-control-request-headers":
          "authorization,x-shed-protocol,x-shed-version",
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers["access-control-allow-origin"], origin);
    assert.match(
      preflight.headers["access-control-allow-headers"],
      /authorization/i,
    );
    assert.equal(
      (
        await send("/v1/version", {
          headers: { origin: "https://other.invalid" },
        })
      ).status,
      403,
    );
    const version = await send("/v1/version");
    assert.equal(version.status, 200);
    const {
      protocol,
      minimum,
      release: versionName,
    } = JSON.parse(version.data);
    assert.equal(versionName, release);
    assert(Number.isInteger(protocol) && minimum > 0 && minimum <= protocol);
    const compatibility = {
      "x-shed-version": release,
      "x-shed-protocol": String(protocol),
    };
    const api = async (path, status = 200, options = {}) => {
      const response = await send(path, { ...options, headers: compatibility });
      assert.equal(
        response.status,
        status,
        (options.method || "GET") +
          " " +
          path +
          " failed with HTTP " +
          response.status,
      );
      assert.equal(response.headers["access-control-allow-origin"], origin);
      assert.match(response.headers["cache-control"], /no-store/);
      for (const [name, value] of Object.entries({
        ...compatibility,
        "x-shed-min-protocol": String(minimum),
      })) {
        assert.equal(response.headers[name], value);
        assert(
          response.headers["access-control-expose-headers"]
            .toLowerCase()
            .includes(name),
        );
      }
      return response.data;
    };
    assert.equal(
      (
        await send("/v1/session", {
          headers: {
            ...compatibility,
            "x-shed-protocol": String(protocol + 1),
          },
        })
      ).status,
      426,
    );
    await api("/v1/session", 401);
    const post = async (path, key, body, status = 201) =>
      JSON.parse(await api(path, status, { key, method: "POST", body }));
    const project = await post("/v1/projects", owner, {
      name: "Proxy kitchen",
    });
    assert.equal(project.path, "/p/" + project.id);
    const prefix = project.path + "/v1/";
    const { code } = await post(prefix + "invites", owner, {
      label: "Reviewer",
    });
    assert(code);
    const member = await post(prefix + "join", undefined, { code }, 200);
    assert(member.key && member.key !== owner);
    assert.equal(member.project.id, project.id);
    await post(prefix + "join", undefined, { code }, 403);
    const session = JSON.parse(
      await api(prefix + "session", 200, { key: member.key }),
    );
    assert(!session.owner && session.keyId === member.id);
    await post("/v1/projects", member.key, { name: "Not permitted" }, 403);
    const payload = randomBytes(128 * 1024 + 1);
    const hash = createHash("sha256").update(payload).digest("hex");
    const scope = prefix + "projects/" + project.id + "/";
    const file = scope + "files/" + hash;
    await api(file, 201, { method: "PUT", key: member.key, body: payload });
    const note = {
      id: randomUUID(),
      deviceId: randomUUID(),
      nickname: "Alex",
      branch: "main",
      thread: randomUUID(),
      kind: "message",
      payload: {
        id: randomUUID(),
        role: "user",
        title: "Kitchen",
        text: "Look at this",
        events: [],
        files: [{ name: "sample.bin", hash }],
      },
    };
    const receipt = await post(scope + "events", member.key, note);
    const feed = JSON.parse(
      await api(scope + "events?after=0", 200, { key: owner }),
    );
    assert.equal(feed.events.length, 1);
    const [event] = feed.events;
    assert.equal(event.seq, receipt.seq);
    assert.equal(event.keyId, member.id);
    assert.equal(event.payload.files[0].hash, hash);
    assert((await api(file, 200, { key: owner })).equals(payload));
    await api("/v1/keys/" + member.id, 200, { key: owner, method: "DELETE" });
    await api(file, 401, { key: member.key });
    const output = logs();
    assert(
      ![owner, code, member.key].some((value) => output.includes(value)),
      "Service logs included private test material.",
    );
    console.log(
      "Verified HTTPS proxy, protocol, project invitation, shared file and revocation.",
    );
  } finally {
    const closed = once(proxy, "close");
    proxy.close();
    proxy.closeAllConnections();
    await closed;
  }
}
