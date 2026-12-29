import { desktop } from "./harness.mjs";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { once } from "node:events";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
const dir = mkdtempSync(join(tmpdir(), "shed-copy-")),
  key = randomUUID();
const server = spawn(resolve("out/shed-sync.exe"), [], {
  cwd: dir,
  windowsHide: true,
  env: {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([k]) => !k.startsWith("SHED_")),
    ),
    SHED_OWNER_KEY: key,
    SHED_DATA: dir,
    SHED_PORT: "0",
  },
});
try {
  const [message] = await once(server.stdout, "data");
  const url = message.toString().trim().split(" at ")[1];
  async function api(path, body) {
    const res = await fetch(new URL("v1/" + path, url), {
      method: body ? "POST" : "GET",
      headers: { authorization: "Bearer " + key },
      body: JSON.stringify(body),
    });
    assert(res.ok);
    return res.json();
  }
  const member = await api("keys", { label: "Studio" });
  const connect = async (btn, label, isOwner) => {
    await label("Server address").fill(url);
    await btn("API key");
    await label("API key").fill(isOwner ? key : member.key);
    await label("Nickname").fill(isOwner ? "Ali" : "Bo");
    await btn("Connect server");
  };
  let commit;
  await desktop("publish-copy", async ({ p, label, title, btn, repo, git }) => {
    writeFileSync(join(repo, ".env"), "private local settings");
    commit = git("rev-parse", "HEAD").trim();
    await title("Server projects");
    await connect(btn, label, true);
    await btn("Share with server");
    await btn("Share project");
    await p.locator("dialog[open]").waitFor({ state: "hidden" });
    await btn("Settings");
    await btn("Team sync");
    await btn("Review project copy");
    const consent = p.getByLabel(/I checked the history/);
    await consent.waitFor();
    assert(await p.getByRole("button", { name: "Publish copy" }).isDisabled());
    await p
      .locator(".copyPanel")
      .screenshot({ path: ".context/screens/publish-copy.png" });
    const project = (await api("projects")).find(
      (project) => project.name === "Demo kitchen",
    );
    assert(project);
    assert.equal((await api("projects/" + project.id + "/bundle")).copy, null);
    await consent.check();
    await btn("Publish copy");
    await p.getByRole("button", { name: "Remove download" }).waitFor();
    assert.equal(
      (await api("projects/" + project.id + "/bundle")).copy.head,
      commit,
    );
  });
  await desktop(
    "join-copy",
    async ({ p, btn, label, tmp }) => {
      await btn("Server projects");
      await connect(btn, label, false);
      await p
        .locator(".serverProject")
        .filter({ hasText: "Demo kitchen" })
        .click();
      await btn("Download a copy");
      await p
        .locator(".projectBrowser")
        .screenshot({ path: ".context/screens/join-copy.png" });
      const dest = join(tmp, "our game");
      await label("Local checkout").fill(dest);
      await btn("Download and open");
      await btn("Cancel");
      assert(!existsSync(dest));
      await btn("Download and open");
      await btn("Continue");
      await p
        .locator(".currentProject small")
        .filter({ hasText: new URL(url).host })
        .waitFor();
      const git = (...args) =>
        execFileSync("git", args, {
          cwd: dest,
          encoding: "utf8",
          env: {
            ...process.env,
            GIT_CONFIG_GLOBAL: "NUL",
            GIT_CONFIG_NOSYSTEM: "1",
          },
        }).trim();
      assert.equal(git("rev-parse", "HEAD"), commit);
      assert.equal(git("status", "--porcelain"), "");
      assert.equal(git("remote"), "");
      assert.equal(
        readFileSync(join(dest, "card-asd.gd"), "utf8").trim(),
        "var speed = 5",
      );
      assert(!existsSync(join(dest, ".env")));
    },
    false,
    null,
  );
  console.log(
    "Published and opened a committed project in two separate desktop profiles.",
  );
} finally {
  if (server.exitCode === null) {
    const stopped = once(server, "exit");
    server.kill();
    await stopped;
  }
  rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
}
