import { browserFixture } from "./browser-fixture.mjs";
import assert from "node:assert/strict";
await browserFixture("join-browser", async (p, open) => {
  const draft = p.getByLabel("Message", { exact: true });
  await draft.waitFor();
  await p.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    window.recoverSpace = () => {
      IDBObjectStore.prototype.put = put;
    };
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === "keyval")
        throw new DOMException("Full disk while saving", "QuotaExceededError");
      return put.apply(this, args);
    };
  });
  const line = "Keep this draft when storage fills up";
  await draft.fill(line);
  const retry = p.getByRole("button", { name: "Retry save" });
  await retry.waitFor();
  await retry.click();
  await p.getByText(/Storage is full/).waitFor();
  assert.equal(await draft.inputValue(), line);
  await p.evaluate(() => window.recoverSpace());
  await retry.click();
  await retry.waitFor({ state: "detached" });
  await p.getByText("Workspace saved", { exact: true }).waitFor();
  const context = p.context();
  await p.close();
  const next = await open(undefined, context);
  assert.equal(
    await next.getByLabel("Message", { exact: true }).inputValue(),
    line,
  );
});
