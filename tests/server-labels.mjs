import { browserFixture } from "./browser-fixture.mjs";
import { withServer } from "./browser-server.mjs";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";

mkdirSync(".context/screens", { recursive: true });
await browserFixture("join-browser", async (p, open, origin) =>
  withServer(origin, (first) =>
    withServer(origin, async (second) => {
      const servers = [first, second];
      const labels = ["Art studio", "Playtest team"];
      const tasks = ["Paint counters", "Check controls"];
      const addresses = servers.map((s) => new URL(s.url).origin);
      const button = (name) =>
        p.getByRole("button", { name, exact: true }).click();
      const label = (name) => p.getByLabel(name, { exact: true });
      const title = (name) => p.getByTitle(name, { exact: true }).click();
      const snap = (name) =>
        p.screenshot({ path: ".context/screens/" + name + ".png" });
      const state = () =>
        p.evaluate(() => localStorage.getItem("shed.server-names.v1"));
      const heading = p.locator(".directoryHead");
      const directory = p.locator(".projectLocations");
      const switcher = p.locator(".profileRows");
      const forbidden = [];
      const failStorageOnce = (method) =>
        p.evaluate((method) => {
          const original = Storage.prototype[method];
          Storage.prototype[method] = function (key, ...args) {
            if (key === "shed.server-names.v1") {
              Storage.prototype[method] = original;
              throw new DOMException("Quota exceeded", "QuotaExceededError");
            }
            return original.call(this, key, ...args);
          };
        }, method);
      const compose = (field, key) =>
        field.evaluate(
          (el, key) =>
            el.dispatchEvent(
              new KeyboardEvent("keydown", {
                key,
                bubbles: true,
                isComposing: true,
              }),
            ),
          key,
        );
      p.on("request", (r) => {
        const data =
          decodeURIComponent(r.url()) +
          JSON.stringify(r.headers()) +
          (r.postData() || "");
        if (labels.some((name) => data.includes(name)))
          forbidden.push(r.method());
      });
      for (const [index, s] of servers.entries()) {
        const project = await fetch(new URL("v1/projects", s.url), {
          method: "POST",
          headers: { authorization: "Bearer " + s.key },
          body: JSON.stringify({
            name: "Kitchen",
            repo: "https://example.org/studio/kitchen.git",
          }),
        });
        assert.equal(project.status, 201);
        await title("Server projects");
        if (index) await button("Add server");
        await label("Server address").fill(s.url);
        await button("API key");
        await label("API key").fill(s.key);
        await label("Nickname").fill("Ali");
        await button("Connect server");
        await button("Name this server");
        const editor = label("Name on this device");
        if (!index) {
          const paste = (text) =>
            editor.evaluate((input, raw) => {
              const clipboardData = new DataTransfer();
              clipboardData.setData("text/plain", raw);
              return input.dispatchEvent(
                new ClipboardEvent("paste", {
                  bubbles: true,
                  cancelable: true,
                  clipboardData,
                }),
              );
            }, text);
          assert.equal(await paste(s.key), false);
          await editor.fill("Studio");
          assert.equal(await paste(" (North)"), true);
          await editor.fill(s.key);
          await button("Save name");
          await p.getByText(/Leave out links/).waitFor();
          assert.equal(await state(), null);
        } else {
          await editor.fill(labels[0].toLowerCase());
          await button("Save name");
          await p.getByText(/already uses this name/).waitFor();
        }
        await editor.fill(labels[index]);
        await button("Save name");
        await heading.getByText(labels[index]).waitFor();
        assert((await heading.innerText()).includes(addresses[index]));
        await p
          .locator(".serverProject")
          .filter({ hasText: "Link project" })
          .click();
        const scope = await p.locator(".serverIdentity").innerText();
        assert(
          scope.includes(labels[index]) && scope.includes(addresses[index]),
        );
        await button("Link and open");
        await p
          .locator(".currentProject small")
          .filter({ hasText: labels[index] })
          .waitFor();
        await p.locator(".navscroll").getByText("Tasks").first().click();
        await button("New task");
        await label("Title").fill(tasks[index]);
        await button("Save");
        await p
          .locator(".taskCard")
          .filter({ hasText: tasks[index] })
          .waitFor();
        assert.equal(await p.locator(".taskCard").count(), 1);
      }
      const names = await state();
      for (const s of servers) assert(!names.includes(s.key));
      assert.deepEqual(
        JSON.parse(names),
        addresses.map((url, i) => [url, labels[i]]),
      );
      const clean = await p.evaluate(async (labels) => {
        const request = indexedDB.open("keyval-store");
        const db = await new Promise((ok, fail) => {
          request.onsuccess = () => ok(request.result);
          request.onerror = () => fail(request.error);
        });
        try {
          const read = db.transaction("keyval").objectStore("keyval").getAll();
          const entries = await new Promise((ok, fail) => {
            read.onsuccess = () => ok(read.result);
            read.onerror = () => fail(read.error);
          });
          return (
            entries.some(
              (row) =>
                Array.isArray(row) &&
                row.length === 2 &&
                row.every((host) => !!host?.key && !!host?.url),
            ) &&
            entries.some((row) => row.config?.projectId) &&
            !labels.some((name) => JSON.stringify(entries).includes(name))
          );
        } finally {
          db.close();
        }
      }, labels);
      assert(
        clean,
        "Device names must remain separate from host credentials and project state.",
      );
      const profiles = await p.evaluate(() =>
        JSON.parse(localStorage.projects),
      );
      const linked = profiles.filter((x) => x.server);
      assert.equal(linked.length, 2);
      assert.equal(linked[0].path, linked[1].path);
      const visitor = await open();
      assert.equal(
        await visitor.evaluate(() =>
          localStorage.getItem("shed.server-names.v1"),
        ),
        null,
      );
      await visitor.close();
      for (const name of labels)
        assert(!JSON.stringify(profiles).includes(name));
      await p.keyboard.press("Control+Shift+o");
      const find = label("Find recent projects");
      await find.waitFor();
      const entries = switcher.locator("button");
      for (const [index, name] of labels.entries()) {
        const item = entries.filter({ hasText: name });
        assert.equal(await item.count(), 1);
        assert(
          (await item.innerText()).includes(new URL(addresses[index]).host),
        );
      }
      await snap("server-switch");
      const write = (raw) =>
        p.evaluate((value) => {
          const frame = document.createElement("iframe");
          frame.hidden = true;
          document.body.append(frame);
          frame.contentWindow.localStorage.setItem(
            "shed.server-names.v1",
            value,
          );
          frame.remove();
        }, raw);
      await write(names.replace(labels[0], "\u05d0\u05d1\u05d2"));
      await switcher
        .locator("bdi")
        .filter({ hasText: "\u05d0\u05d1\u05d2" })
        .waitFor();
      await write(names);
      await switcher.getByText(labels[0]).waitFor();
      await write("broken");
      await switcher.getByText(labels[0]).waitFor({ state: "hidden" });
      await write(names);
      await switcher.getByText(labels[0]).waitFor();
      await find.fill("studio Kitchen");
      assert.equal(await entries.count(), 1);
      await compose(find, "Enter");
      assert(await find.isVisible());
      await find.press("Enter");
      await p
        .locator(".currentProject small")
        .filter({ hasText: labels[0] })
        .waitFor();
      await p.locator(".navscroll").getByText("Tasks").first().click();
      await p.locator(".taskCard").filter({ hasText: tasks[0] }).waitFor();
      assert.equal(await p.locator(".taskCard").count(), 1);
      await title("Server projects");
      await heading.getByText(labels[0]).waitFor();
      await p.getByTitle("Refresh projects").waitFor();
      await p.getByText("Ali / Owner").waitFor();
      await snap("server-names");
      await p.setViewportSize({ width: 400, height: 720 });
      assert(
        await p
          .locator(".projectBrowser")
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      );
      await snap("server-names-small");
      await p.setViewportSize({ width: 1200, height: 820 });
      const search = label("Find a server");
      await search.fill("playtest");
      assert.equal(await directory.getByText(labels[0]).count(), 0);
      await compose(search, "Escape");
      await compose(search, "Enter");
      assert.equal(await search.inputValue(), "playtest");
      await p.route(
        /\/v1\/projects\?view=directory$/,
        (route) => route.abort(),
        { times: 1 },
      );
      await search.press("Enter");
      await heading.getByText(labels[1]).waitFor();
      await heading.getByText("Saved server").waitFor();
      await button("Rename server on this device");
      await label("Name on this device").fill("Draft");
      await compose(label("Name on this device"), "Escape");
      await failStorageOnce("setItem");
      await button("Save name");
      await p.getByText("Could not save this name on your device.").waitFor();
      assert.equal(await state(), names);
      await label("Name on this device").press("Escape");
      await heading.getByText(labels[1]).waitFor();
      await button("Rename server on this device");
      await button("Remove name");
      await heading.getByText(new URL(addresses[1]).host).waitFor();
      assert.equal(JSON.parse(await state()).length, 1);
      await search.fill(addresses[0]);
      await search.press("Enter");
      await heading.getByText(labels[0]).waitFor();
      await title("Edit connection");
      assert.equal(await label("Server address").inputValue(), addresses[0]);
      await button("Cancel");
      await p.locator(".serverOptions summary").click();
      await button("Forget server");
      const prompt = p.getByRole("dialog", { name: "Confirm action" });
      assert((await prompt.innerText()).includes(addresses[0]));
      await button("Continue");
      await heading.getByText(new URL(addresses[1]).host).waitFor();
      assert.equal(await state(), null);
      await button("Name this server");
      await label("Name on this device").fill("Review");
      await button("Save name");
      await failStorageOnce("removeItem");
      await p.locator(".serverOptions summary").click();
      await button("Forget server");
      await button("Continue");
      await p.getByText(/server was forgotten/).waitFor();
      await label("Server address").waitFor();
      assert.deepEqual(forbidden, []);
      assert.deepEqual(await p.evaluate(() => window.unknown || []), []);
      console.log(
        "Two identical server projects, local names, safe selection, switching and privacy passed.",
      );
    }),
  ),
);
