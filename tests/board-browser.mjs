import { browserFixture } from "./browser-fixture.mjs";
import { exerciseBoard } from "./board-checks.mjs";
await browserFixture("board-browser", async (p) =>
  exerciseBoard({
    p,
    btn: (name) => p.getByRole("button", { name, exact: true }).first().click(),
    label: (name) => p.getByLabel(name, { exact: true }).first(),
    title: (name) => p.getByTitle(name, { exact: true }).first().click(),
    snap: () => {},
  }),
);
