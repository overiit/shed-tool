import { test, expect } from "bun:test";
import { slug } from "../src/native";
import { searchText, visibleFile, defaults } from "../src/search";
import { chatFor, blank, addChat } from "../src/state";
import { readFields } from "../src/suggestions";
import { responseText } from "../src/response";

test("workspace names avoid branch and namespace collisions", () => {
  expect(
    slug("Kitchen / Lighting!", ["Kitchen-lighting", "kitchen-lighting-2"]),
  ).toBe("kitchen-lighting-3");
  expect(slug("Kitchen", ["kitchen/test"])).toBe("kitchen-2");
  expect(slug(" ? ", [])).toBe("workspace");
});
test("search respects extension order and hidden paths", () => {
  expect(searchText("src/card-asd.gd", "card.gd")).toBe(true);
  expect(searchText("card.gd.uid", "card.gd")).toBe(true);
  expect(searchText("guagd-card", "card.gd")).toBe(false);
  expect(
    visibleFile("card.gd.uid", {
      ...defaults,
      rules: [{ pattern: "\\.uid$", enabled: true }],
    }),
  ).toBe(false);
});
test("switching tabs and branches keeps drafts separate", () => {
  const p = blank();
  const chat = chatFor(p, "main");
  chat.draft = "Adjust shadows";
  const second = addChat(p, "main");
  expect(chatFor(p, "main")).toBe(second);
  expect(chatFor(p, "test").draft).toBe("");
  second.closed = true;
  expect(chatFor(p, "main").draft).toBe("Adjust shadows");
});
test("render validated controls only, preserve invalid responses for review", () => {
  const fields = JSON.stringify([
    { label: "Exposure", min: 0, max: 2, value: 1 },
  ]);
  expect(readFields(fields)).toHaveLength(1);
  expect(responseText("Test\nSHED_CONTROLS: " + fields)).toBe("Test");
  expect(
    readFields('[{"label":"Run","options":"bad","value":"bad"}]'),
  ).toHaveLength(0);
  expect(responseText("SHED_CONTROLS: invalid")).toBe("SHED_CONTROLS: invalid");
});
