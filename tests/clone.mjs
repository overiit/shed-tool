import { desktop } from "./harness.mjs";
import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  writeFileSync,
  readdirSync,
  existsSync,
  readFileSync,
  mkdirSync,
} from "node:fs";
import assert from "node:assert/strict";

await desktop(
  "clone",
  async ({ p, label, btn, git, repo, tmp }) => {
    for (let i = 0; i < 164; i++)
      writeFileSync(join(repo, "texture-" + i), randomBytes(24000));
    git("add", ".");
    git("commit", "-m", "Add textures");
    execFileSync("git", [
      "clone",
      "-q",
      "--bare",
      repo,
      join(tmp, "studio.git"),
    ]);
    let slow = true;
    const server = createServer(async (req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      if (!url.pathname.startsWith("/studio.git/")) {
        res.writeHead(404).end();
        return;
      }
      const data = [];
      for await (const chunk of req) data.push(chunk);
      const input = Buffer.concat(data);
      const result = execFileSync("git", ["http-backend"], {
        cwd: tmp,
        maxBuffer: 8 * 1024 * 1024,
        input,
        env: {
          ...process.env,
          GIT_PROJECT_ROOT: tmp,
          GIT_HTTP_EXPORT_ALL: "1",
          PATH_INFO: url.pathname,
          QUERY_STRING: url.search.slice(1),
          REQUEST_METHOD: req.method,
          CONTENT_TYPE: req.headers["content-type"] || "",
          CONTENT_LENGTH: String(input.length),
        },
      });
      const split = result.indexOf("\r\n\r\n");
      for (const line of result.subarray(0, split).toString().split("\r\n")) {
        const index = line.indexOf(":");
        res.setHeader(line.slice(0, index), line.slice(index + 1).trim());
      }
      for (
        let pos = split + 4;
        pos < result.length && !res.destroyed;
        pos += 32768
      ) {
        res.write(result.subarray(pos, pos + 32768));
        if (slow) await delay(60);
      }
      res.end();
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const address =
        "http://127.0.0.1:" + server.address().port + "/studio.git";
      const dest = join(tmp, "New studio");
      await btn("Clone");
      await label("Git remote").fill(address);
      await label("Project folder").fill(dest);
      await p.getByText(/GiB free/).waitFor();
      await btn("Clone repository");
      await p.getByText(/Downloading history [1-9][0-9]%/).waitFor();
      await p.getByText(/GiB free/).waitFor();
      await p.screenshot({
        path: resolve(".context/screens/clone-progress.png"),
        mask: [label("Project folder")],
        maskColor: "#272725",
      });
      await btn("Cancel download");
      await p.getByText(/Download cancelled/).waitFor();
      const clean = () =>
        assert(
          !readdirSync(tmp).some((name) => name.startsWith(".shed-download-")),
        );
      clean();
      assert(!existsSync(dest));
      await label("Git remote").fill(
        address.replace("studio.git", "missing.git"),
      );
      await btn("Clone repository");
      await p.getByText(/Project not found/).waitFor();
      clean();
      assert(!existsSync(dest));
      await label("Git remote").fill(address);
      const existing = join(tmp, "Existing");
      mkdirSync(existing);
      writeFileSync(join(existing, "keep.txt"), "saved");
      await label("Project folder").fill(existing);
      await btn("Clone repository");
      await p.getByText(/Choose a new folder name\. If/).waitFor();
      assert.equal(readFileSync(join(existing, "keep.txt"), "utf8"), "saved");
      await label("Project folder").fill(dest);
      await label("Git remote").fill(
        address.replace("http://", "http://test:private-value@"),
      );
      await btn("Clone repository");
      await p.getByText(/without embedded credentials/).waitFor();
      assert(
        !(await p.locator('[role="alert"]').innerText()).includes(
          "private-value",
        ),
      );
      slow = false;
      await label("Git remote").fill(address);
      await btn("Clone repository");
      await p.locator(".treeNav").waitFor();
      assert.deepEqual(
        readFileSync(join(dest, "texture-13")),
        readFileSync(join(repo, "texture-13")),
      );
      clean();
      console.log(
        "Git HTTP progress, cancel, cleanup, existing folder, secret rejection and retry passed",
      );
    } finally {
      server.closeAllConnections();
      server.close();
    }
  },
  false,
  null,
);
