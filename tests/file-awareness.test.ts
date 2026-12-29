import { privateRunPath, hasRunningJob } from "../src/private-paths";
import { test, expect } from "bun:test";
import { SyncClient, type Presence } from "../sync/client";
import { validPresence, PRESENCE_TTL, presencePath } from "../sync/protocol";
import { changedPaths, indexActivity } from "../src/FileActivity";

const peer: Presence = {
  deviceId: "sample",
  nickname: "Robin",
  branch: "levels",
  seen: 1000,
  files: ["art/dish.png", "art/dish.png"],
};
const config = {
  url: "http://127.0.0.1:4141",
  key: "test",
  nickname: "Test",
  deviceId: "device",
};
test("presence uses relative paths and only with permission", () => {
  const paths = [
    "/home/ann/art.png",
    "../secrets.txt",
    "foo/../secret",
    "C:/art.png",
    "C:\\private.txt",
    "//server/share",
    "auth.json",
    ".env.local",
    "data/credentials.json",
    "key.pem",
    ".git/index",
  ];
  for (const path of paths) {
    expect(presencePath(path)).toBe(false);
    expect(validPresence({ ...peer, files: [path] })).toBe(true);
  }
  const client = new SyncClient(config);
  client.presence(peer);
  expect(client["current"]?.files).toBeUndefined();
  const visible = new SyncClient({ ...config, shareFilenames: true });
  visible.presence({ ...peer, files: [...paths, "art/hero 1.png"] });
  expect(visible["current"]?.files).toEqual(["art/hero 1.png"]);
});
test("old and new paths report overlap across branches", () => {
  const changes = [
    { path: "art/bowl.png", oldPath: "art/dish.png", index: "R", work: " " },
  ];
  expect(changedPaths(changes)).toEqual(["art/bowl.png", "art/dish.png"]);
  const index = indexActivity(
    [peer, { ...peer, branch: "lighting", nickname: "Sam" }],
    changes,
  );
  expect(index.size).toBe(1);
  expect(index.get("art/bowl.png")?.people.map((x) => x.nickname)).toEqual([
    "Robin",
    "Sam",
  ]);
  expect(index.get("art/bowl.png")?.local).toBe(true);
  expect(indexActivity([peer], []).get("art/dish.png")?.local).toBe(false);
});
test("peer expiry survives clock skew or a stalled connection", async () => {
  let live: Presence[] = [];
  const client = new SyncClient(config, { onPeers: (rows) => (live = rows) });
  client["showPeers"]([{ ...peer, files: [".env.example", "art/plate.png"] }]);
  expect(live[0].files).toEqual(["art/plate.png"]);
  client["showPeers"](
    [peer, { ...peer, seen: 900 }],
    peer.seen + PRESENCE_TTL - 40,
  );
  await Bun.sleep(85);
  expect(live).toHaveLength(0);
  client["showPeers"]([peer], peer.seen);
  expect(live).toHaveLength(1);
  client.stop();
  expect(live).toHaveLength(0);
});

test("private runs follow the checkout across Windows path spellings", () => {
  const root = "C:\\Studio\\Workspace";
  expect(privateRunPath("c:/studio/workspace", { [root]: "job" })).toBe(root);
  expect(hasRunningJob("c:/studio/workspace", new Map([[root, "job"]]))).toBe(
    true,
  );
  expect(privateRunPath("/studio", { "/Studio": "job" })).toBeUndefined();
});
