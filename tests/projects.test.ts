import { expect, test } from "bun:test";
import { linkIdentity, sameLink, queueIdentity } from "../sync/client";
import {
  visibleProfiles,
  profileFor,
  projectLabel,
  projectName,
  projectLocation,
} from "../src/projects";
import { parseInvite, inviteLink } from "../src/hosts";
import { localName } from "../src/server-labels";

test("local server names accept short labels and reject keys, URLs and ambiguous control characters", () => {
  expect(localName("  Studio    A   ")).toBe("Studio A");
  expect(localName("Cafe\u0301")).toBe("Caf\u00e9");
  expect(localName("k".repeat(23))).toHaveLength(23);
  expect(localName("A ".repeat(19) + "BB")).toHaveLength(40);
  expect(localName("A & B (North)")).toBe("A & B (North)");
  expect(localName("Gr\u00fcne K\u00fcche")).toBe("Gr\u00fcne K\u00fcche");
  for (const name of [
    "https://studio.example.org",
    "#invite=123",
    "test\nname",
    "Demo\u202ekey",
    "Demo\ufe0f",
    "A ".repeat(19) + "BBB",
    "k".repeat(24),
    "A".repeat(27),
    "Demo " + "c".repeat(24),
    crypto.randomUUID(),
    "shed_" + "0".repeat(43),
  ]) {
    expect(() => localName(name)).toThrow("Leave out links");
  }
});

const path = "/games/kitchen";
const a = {
  projectId: "abc",
  url: "https://studio.example.org",
  nickname: "A",
  key: "test",
};
const b = { ...a, url: "https://team.example.org" };
test("team names and offline locations stay distinct from the local folder", () => {
  const ref = { id: path, path, title: "Kitchen Studio" };
  const server = { ...ref, server: a.url + "/shed/" };
  expect(projectName(ref)).toBe("kitchen");
  expect(projectLocation(ref)).toBe("This computer");
  expect(projectName(server)).toBe("Kitchen Studio");
  expect(projectLocation(server)).toBe("Team / studio.example.org/shed/");
  expect(projectLocation({ ...server, offline: true })).toBe(
    "Offline / studio.example.org/shed/",
  );
});
test("separate profiles for each server and a local checkout", () => {
  const team = profileFor(path, a, []);
  expect(profileFor(path, b, [])).not.toBe(team);
  expect(profileFor(path, undefined, [])).toBe(path);
  expect(
    profileFor(path, a, [
      { id: team, path, server: a.url, projectId: a.projectId },
    ]),
  ).toBe(team);
  expect(projectLabel({ id: team, path, server: a.url, offline: true })).toBe(
    "studio.example.org (offline)",
  );
});
test("an older linked project still uses its path key after removal from recents", () => {
  expect(profileFor(path, a, [], a)).toBe(path);
  expect(profileFor(path, undefined, [], a)).not.toBe(path);
  expect(profileFor(path, undefined, [{ id: path, path }], a)).not.toBe(path);
  expect(profileFor(path, b, [], a)).not.toBe(path);
  expect(
    profileFor(path, undefined, [{ path, id: path, server: a.url }]),
  ).not.toBe(path);
});
test("invitation links do not send codes as request parameters", () => {
  const code = "fixture-invite-1234";
  const link = inviteLink(a.url, code);
  expect(link.split("#")[0]).toBe(a.url);
  expect(parseInvite(link)).toEqual({ url: a.url, code });
  expect(parseInvite(a.url)).toBeUndefined();
  expect(() => parseInvite(link.replace("https:", "http:"))).toThrow();
  expect(() => parseInvite(link.replace("#", "?x=y#"))).toThrow();
  expect(() => parseInvite(link.replace(code, ""))).toThrow();
});

test("reconnect retains only device and queue identity on the same link", async () => {
  const prior = { ...a, deviceId: "desktop", queueId: await queueIdentity(a) };
  const last = linkIdentity(prior);
  expect(Object.keys(last).sort()).toEqual([
    "deviceId",
    "projectId",
    "queueId",
    "url",
  ]);
  expect(sameLink(last, b)).toBe(false);
  expect(sameLink(last, { ...a, projectId: "different" })).toBe(false);
  expect(sameLink(last, a)).toBe(true);
  expect(sameLink(last, { ...a, url: a.url + "/" })).toBe(true);
  const updated = { ...a, key: "replacement" };
  expect(await queueIdentity(updated)).not.toBe(prior.queueId);
  expect(await queueIdentity({ ...updated, ...last })).toBe(prior.queueId);
});

test("a live profile overrides stale offline state and keeps the last known name", () => {
  const ref = {
    id: path,
    path,
    server: a.url,
    title: "Kitchen",
    offline: true,
  };
  const current = {
    id: path,
    status: "Connected",
    session: { storage: "Live", project: { name: "Kitchen" } },
  };
  const read = () =>
    visibleProfiles(
      [current as unknown as import("../src/session").Workspace],
      [ref],
    )[0];
  expect(read().offline).toBe(false);
  current.status = "Offline";
  current.session = { storage: "Offline", project: { name: "Offline" } };
  expect(read()).toMatchObject({ title: "Kitchen", offline: true });
});
