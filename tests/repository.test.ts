import { test, expect } from "bun:test";
import {
  repositoryOptions,
  repositoryId,
  matchingFolders,
} from "../sync/repository";
test("Git protocols keep distinct ports and never leak credentials", () => {
  const repo = "https://studio.example.com/games/Cafe.git";
  const ssh = "ssh://git@studio.example.com/games/Cafe.git";
  expect(repositoryId(repo)).toBe(repositoryId(ssh));
  expect(repositoryOptions(ssh)[1].url).toBe(repo);
  const other = ssh.replace(".com/", ".com:2222/");
  expect(repositoryOptions(other)).toHaveLength(1);
  expect(repositoryId(other)).not.toBe(repositoryId(repo));
  expect(repositoryId(other)).not.toBe(
    repositoryId(repo.replace(".com/", ".com:2222/")),
  );
  for (const invalid of [
    "https://user:pass@git.org/a",
    "ssh://git@-option/x",
    "https://example.com/a/../b",
    "https://git.org:65536/game",
    "https://git.org/chip?token=key",
    "git@-x:a",
  ])
    expect(repositoryOptions(invalid)).toEqual([]);
  expect(
    matchingFolders(repo, ["local", "second", "other", "local"], {
      second: ssh,
      local: repo,
      other,
    }),
  ).toEqual(["local", "second"]);
});
