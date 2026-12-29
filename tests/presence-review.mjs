import { browserFixture } from "./browser-fixture.mjs";
import { withServer } from "./browser-server.mjs";
import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
mkdirSync(".context/screens", { recursive: true });
await browserFixture("presence-review", async (p, open, origin) =>
  withServer(origin, async ({ url, key }) => {
    await p.setViewportSize({ width: 840, height: 550 });
    const observer = await open();
    const wire = [],
      payloads = [];
    p.on("request", (r) => {
      if (!r.url().startsWith(url) || r.method() !== "POST") return;
      if (r.url().endsWith("/presence")) wire.push(r.postDataJSON());
      if (!r.url().endsWith("/session")) payloads.push(r.postData() || "");
    });
    await observer.evaluate((config) => window.connectTeam(config, true), {
      url,
      key,
      nickname: "Robin",
      deviceId: randomUUID(),
    });
    await p.evaluate((config) => window.connectTeam(config), {
      url,
      key,
      nickname: "Ali",
      deviceId: randomUUID(),
    });
    const [team, secret, personal, other] = await p.evaluate(() => window.ids);
    const draft = p.getByRole("textbox", { name: "Message" });
    const button = (name) => p.getByRole("button", { name, exact: true });
    const shot = async (name) =>
      p.screenshot({ path: ".context/screens/" + name + ".png" });
    const presence = async (action, match) => {
      const next = p.waitForRequest(
        (r) =>
          r.method() === "POST" &&
          r.url().endsWith("/presence") &&
          match(r.postDataJSON()),
      );
      await action();
      return (await next).postDataJSON();
    };
    const minimal = (x) => !["typing", "x", "y", "files"].some((k) => k in x);
    const title = p.locator(".chatVisibility strong");
    const settings = async () => {
      await button("Nickname and presence").click();
      await p.getByRole("dialog").waitFor();
    };
    const save = async () => {
      await button("Save profile").click();
      await p.getByRole("dialog").waitFor({ state: "detached" });
      await p.waitForFunction(() => window.connected());
    };
    await observer.waitForFunction((id) => window.peer()?.thread === id, team);
    await draft.fill("hidden-before-opt-in");
    await draft.hover();
    await p.evaluate(() => window.change("unpublished-project.txt"));
    await settings();
    assert.equal(await p.getByRole("checkbox", { checked: true }).count(), 0);
    assert(wire.length > 0 && wire.every(minimal));
    await p.getByLabel(/unsent text/).check();
    await presence(save, (x) => x.thread === team && minimal(x));
    await draft.hover();
    await presence(
      () => draft.fill("Typing only"),
      (x) => x.typing === "Typing only" && !x.files && x.x === undefined,
    );
    await observer.waitForFunction(
      () =>
        window.peer()?.typing === "Typing only" &&
        window.peer().x === undefined &&
        !window.peer().files,
    );
    await settings();
    await p.getByLabel(/Share my cursor/).check();
    await p.getByLabel(/changed filenames/).check();
    await shot("presence-settings");
    await presence(
      save,
      (x) => x.thread === team && x.files?.includes("unpublished-project.txt"),
    );
    assert(
      !wire.some(
        (x) => (x.typing && x.typing !== "Typing only") || x.x !== undefined,
      ),
    );
    await draft.fill("Can you check the lighting near the entrance?");
    await shot("presence-team");

    await draft.hover();
    await observer.waitForFunction(
      () =>
        window.peer()?.typing ===
          "Can you check the lighting near the entrance?" &&
        window.peer()?.x > 0 &&
        window.peer()?.y > 0,
    );
    let dropped = false;
    await p.route("**/presence", async (route) => {
      const r = route.request();
      if (!dropped && r.method() === "POST" && !r.postDataJSON().typing) {
        dropped = true;
        return route.abort();
      }
      return route.continue();
    });
    await observer.waitForFunction(
      () => window.peer()?.x > 0 && !window.peer()?.typing,
      undefined,
      { timeout: 10000 },
    );
    assert(dropped);
    await p.unroute("**/presence");
    await draft.fill("Typing only");
    await observer.waitForFunction(
      () => window.peer()?.typing === "Typing only",
    );
    await presence(
      () => p.evaluate(() => window.setActive(false)),
      (x) => !x.thread && !x.typing && !x.x,
    );
    await presence(
      () => p.evaluate(() => window.setActive(true)),
      (x) => x.thread === team && !x.typing && !x.x,
    );
    await draft.fill("Mention @hidden-file-path");
    await p.keyboard.press("Escape");
    await p
      .locator(".composer input[type=file]")
      .first()
      .setInputFiles({
        name: "hidden-upload.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("hidden-body"),
      });
    await draft.fill("hidden-attachment-draft");
    await presence(
      () => draft.hover(),
      (x) => x.thread === team && x.x > 0 && !x.typing,
    );
    await p.evaluate(() => window.clean());
    await presence(
      () => button("New private chat").click(),
      (x) => !x.thread && minimal(x),
    );
    await observer.waitForFunction(
      () =>
        window.peer() &&
        !window.peer().thread &&
        !window.peer().typing &&
        !window.peer().x &&
        !window.peer().files,
    );
    assert.equal(await title.innerText(), "Only you");
    await draft.fill("Review my notes before I post them.");
    await shot("presence-private");
    await draft.fill("hidden-private-note");
    await draft.hover();
    await p.evaluate(() => window.change("hidden-private-filename.png"));
    await presence(
      () => button("New team chat").click(),
      (x) => x.thread === team && minimal(x),
    );
    await p.evaluate(() => window.view(2));
    await title.filter({ hasText: "Only you" }).waitFor();
    assert.equal(await title.innerText(), "Only you");
    await draft.fill("hidden-local-profile");
    await p.evaluate(() => window.change("hidden-local-filename.txt"));
    await presence(
      () => p.evaluate(() => window.view(3)),
      (x) => x.thread === other && minimal(x),
    );
    await draft.fill("hidden-other-profile");
    await draft.hover();
    await presence(
      () => p.evaluate(() => window.view(0)),
      (x) => x.thread === team && minimal(x),
    );
    await p.evaluate(() => window.clean());
    await presence(
      () => p.evaluate(() => window.change("scene.png")),
      (x) => x.files?.includes("scene.png"),
    );
    await p.evaluate(() => window.detach());
    await settings();
    for (const input of await p.getByRole("checkbox").all())
      await input.uncheck();
    await presence(save, (x) => x.thread === team && minimal(x));
    const count = wire.length;
    await draft.hover();
    await draft.fill("hidden-after-revoke");
    await observer.waitForFunction(
      (id) =>
        window.peer()?.thread === id &&
        !window.peer()?.typing &&
        !window.peer()?.x &&
        !window.peer()?.files,
      team,
    );
    await presence(
      () => p.evaluate(() => window.setActive(false)),
      (x) => !x.thread && minimal(x),
    );
    assert(wire.slice(count).every(minimal));
    assert(
      !payloads.some(
        (data) =>
          data.includes("hidden-") ||
          data.includes("Review my notes") ||
          data.includes(secret) ||
          data.includes(personal),
      ),
    );
    assert(
      !wire.some(
        (x) =>
          x.typing &&
          x.typing !== "Typing only" &&
          x.typing !== "Can you check the lighting near the entrance?",
      ),
    );
    console.log(
      "Opt-in presence, private chat, attachments, restored drafts, profiles and opt-out passed",
    );
  }),
);
