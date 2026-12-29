import { execFileSync } from "node:child_process";
const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 32000000 });
const files = git("ls-files", "--cached", "-z").split("\0").filter(Boolean);
let errors = 0;
for (const path of files) {
  if (
    /^docs\/images\/(chat|files|changes|design|prompts|actions)\.png$/.test(
      path,
    )
  ) {
    const png = execFileSync("git", ["show", ":" + path], {
      maxBuffer: 3000000,
    });
    if (
      png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" ||
      png.subarray(-8).toString("hex") !== "49454e44ae426082"
    ) {
      errors++;
      console.error("Invalid screenshot", path);
    }
    continue;
  }
  const text = git("show", ":" + path);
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
git("diff", "--cached", "--check");
console.log(
  files.length,
  "indexed files checked. Allowed: printable ASCII, CR, LF and tab. Issues:",
  errors,
);
if (errors) process.exit(1);
