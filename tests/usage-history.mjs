import { desktop } from "./harness.mjs";
import assert from "node:assert/strict";

await desktop("usage-history", async ({ p, btn, label, title, snap }) => {
  await label("Message").fill("Suggest kitchen commands");
  await title("Send");
  await p.locator(".proposals").waitFor();
  await p.evaluate(async () => {
    const projects = ["Harbour kitchen", "Mobile menus"];
    localStorage.setItem(
      "projects",
      JSON.stringify([
        ...JSON.parse(localStorage.getItem("projects")),
        ...projects,
      ]),
    );
    const db = await new Promise((ok, fail) => {
      const req = indexedDB.open("keyval-store");
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    });
    const tx = db.transaction("keyval", "readwrite");
    const store = tx.objectStore("keyval");
    for (const [i, name] of projects.entries()) {
      const ids = [];
      for (let day = 0; day < 30; day++) {
        const at = new Date();
        at.setDate(at.getDate() - day);
        const claude = (day + i) % 3 === 1;
        const factor = ((day * 3 + day * day + i * 6) % 19) + 1;
        const usage = claude
          ? {
              model: "sonnet",
              input_tokens: factor * 980,
              output_tokens: factor * 181,
              cache_read_input_tokens: factor * 1250,
              total_cost_usd: factor * 0.058,
            }
          : {
              model: "gpt-5.3-codex",
              input_tokens: factor * 1438,
              output_tokens: factor * 172,
              cached_input_tokens: factor * 571,
            };
        const id = name + day;
        ids.push(id);
        store.put(
          {
            id,
            role: "assistant",
            branch: day % 3 ? "main" : "night-shift",
            author: claude ? "Claude Code" : "Codex",
            at: +at,
            usageSource: "local",
            events: [
              {
                type: "usage",
                id,
                text: "Usage",
                usage: { ...usage, private: "do not include" },
              },
            ],
          },
          JSON.stringify(["message", name, id]),
        );
      }
      store.put({ messageIds: ids }, "project:" + name);
    }
    await new Promise((ok, fail) => {
      tx.oncomplete = ok;
      tx.onerror = fail;
    });
    db.close();
  });
  await btn("Codex / Usage");
  const root = p.locator(".usageStats");
  const counts = root.locator(".usageGrid strong");
  await counts.first().waitFor();
  assert.equal(await counts.first().textContent(), "2");
  assert.equal(await counts.last().textContent(), "Unavailable");
  await label("Usage project").selectOption("");
  await root.getByText("61", { exact: true }).waitFor();
  assert(
    await root
      .locator(".usageBars button")
      .evaluateAll((bars) =>
        bars.every(
          (bar) =>
            Math.abs(
              bar.getBoundingClientRect().bottom -
                bar.firstElementChild.getBoundingClientRect().bottom,
            ) < 1,
        ),
      ),
  );
  await snap("usage-history");
  await root.getByRole("button", { name: "Cost", exact: true }).click();
  await snap("usage-costs");
  await root
    .locator(".serverTool > summary")
    .filter({ hasText: "gpt-5.3-codex" })
    .click();
  for (const field of await root.locator(".serverTool[open] input").all())
    await field.fill("2");
  await root
    .getByText(/estimated\./)
    .first()
    .waitFor();
  await root
    .locator(".serverTool > summary")
    .filter({ hasText: "gpt-5.3-codex" })
    .click();
  await label("Usage provider").selectOption("Claude Code");
  assert.equal(await counts.nth(2).textContent(), "20");
  await label("Usage project").selectOption("Harbour kitchen / This computer");
  await root.getByText("10", { exact: true }).waitFor();
  await label("Usage period").selectOption("7");
  await label("Usage workspace").selectOption("main");
  await label("Usage model").selectOption("Claude Code / sonnet");
  await root.locator(".usageBars button[aria-disabled=false]").first().click();
  assert.equal(await label("Usage period").inputValue(), "custom");
  assert.equal(await counts.nth(2).textContent(), "1");
  await root.locator(".serverTool > summary").first().click();
  await root.getByText("Latest report").click();
  assert(!(await root.innerText()).includes("do not include"));
  await root.getByText("Latest report").click();
  await snap("usage-filtered");
  await label("Usage source").selectOption("shared");
  await root.getByText("No usage for these filters").waitFor();
  await p.evaluate(async () => {
    const db = await new Promise((ok) => {
      const req = indexedDB.open("keyval-store");
      req.onsuccess = () => ok(req.result);
    });
    const tx = db.transaction("keyval", "readwrite");
    tx.objectStore("keyval").put(
      { messageIds: [...Array(100).fill("Harbour kitchen0"), "missing"] },
      "project:Harbour kitchen",
    );
    await new Promise((ok) => (tx.oncomplete = ok));
    db.close();
  });
  await label("Usage source").selectOption("local");
  await root.getByRole("button", { name: "Refresh history" }).click();
  await root
    .getByText("Incomplete totals. Could not read Harbour kitchen / This computer.")
    .waitFor();
  assert.equal(await counts.count(), 0);
  console.log(
    "Usage history across projects, filters, graph, rates and privacy passed",
  );
});
