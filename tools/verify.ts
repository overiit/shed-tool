import { execFileSync } from "node:child_process";
const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 32000000 });
const files = git("ls-files", "--stage", "-z")
  .split("\0")
  .filter(Boolean)
  .map((record) => {
    const split = record.indexOf("\t");
    const [mode, oid, stage] = record.slice(0, split).split(" ");
    const path = record.slice(split + 1);
    if (
      split < 0 ||
      stage !== "0" ||
      mode === "160000" ||
      !/^[a-f0-9]+$/.test(oid)
    )
      throw Error("Resolve the index entry for " + path);
    return { oid, path };
  });
const contents = execFileSync("git", ["cat-file", "--batch"], {
  input: files.map(({ oid }) => oid + "\n").join(""),
  maxBuffer: 64 * 1024 * 1024,
});
let offset = 0;
let errors = 0;
for (const { path, oid } of files) {
  const end = contents.indexOf(10, offset);
  const [found, type, length] = contents
    .toString("ascii", offset, end)
    .split(" ");
  const size = Number(length);
  if (
    end < 0 ||
    found !== oid ||
    type !== "blob" ||
    !Number.isSafeInteger(size) ||
    size < 0 ||
    size > 32000000 ||
    contents[end + 1 + size] !== 10
  )
    throw Error("Cannot verify staged contents of " + path);
  const bytes = contents.subarray(end + 1, end + 1 + size);
  offset = end + 2 + size;
  if (
    /^docs\/images\/(chat|files|changes|design|prompts|actions)\.png$/.test(
      path,
    )
  ) {
    const png = bytes;
    if (
      png.length > 3000000 ||
      png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" ||
      png.subarray(-8).toString("hex") !== "49454e44ae426082"
    ) {
      errors++;
      console.error("Invalid screenshot", path);
    }
    continue;
  }
  const text = bytes.toString("utf8");
  if (
    /(^|\/)(\.env|\.context|node_modules|target|screens|dist)(\/|$)|\.(pem|exe|sqlite|db|png|html)$/i.test(
      path,
    ) &&
    path !== "index.html" &&
    path !== "sync/welcome.html"
  ) {
    console.error("Unexpected tracked file", path);
    errors++;
  }
  for (const [i, line] of text.split("\n").entries()) {
    const chars = [
      ...new Set([...line].filter((c) => !/^[\x20-\x7E\t\r]$/.test(c))),
    ];
    if (chars.length) {
      errors++;
      console.error(
        path,
        i + 1,
        chars.map((c) => "U+" + c.codePointAt(0)!.toString(16)).join(" "),
      );
    }
    if (
      /(?:[A-Z]:[\\/]+Users[\\/]+[^<>]|-----BEGIN [A-Z ]*PRIVATE KEY-----|sk-[a-zA-Z0-9_-]{38,})/i.test(
        line,
      )
    ) {
      errors++;
      console.error(path, i + 1, "Review private data");
    }
  }
}
if (offset !== contents.length)
  throw Error("Unexpected data while checking index");
git("diff", "--cached", "--check");
console.log(
  files.length,
  "indexed files checked. Allowed: printable ASCII, CR, LF and tab. Issues:",
  errors,
);
if (errors) process.exit(1);
