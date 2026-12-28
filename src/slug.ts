export function slug(title: string, branches: string[]) {
  const stem =
    title
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[\u0300-\u036f]/gu, "")
      .replace(/[^\p{L}\d]+/gu, "-")
      .slice(0, 64)
      .replace(/^-+|-+$/g, "") || "workspace";
  let name = stem;
  for (
    let n = 2;
    branches.some(
      (s) => s.toLowerCase() === name || s.toLowerCase().startsWith(name + "/"),
    );
    n++
  )
    name = stem + "-" + n;
  return name;
}
