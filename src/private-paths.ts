const key = (root: string) =>
  "shed.hiddenChanges." +
  (root.includes("\\") || /^[a-z]:\//i.test(root)
    ? root.replaceAll("\\", "/").toLowerCase()
    : root);
export function hasRunningJob(
  root: string,
  jobs: ReadonlyMap<string, unknown>,
) {
  if (!jobs.size) return false;
  const target = key(root);
  for (const path of jobs.keys()) if (key(path) === target) return true;
  return false;
}
export function privateRunPath(root: string, runs?: Record<string, string>) {
  if (!runs) return;
  if (runs[root]) return root;
  const target = key(root);
  return Object.keys(runs).find((path) => key(path) === target);
}
const fallback = new Map<string, string>();
export function hiddenChanges(root: string) {
  const name = key(root);
  try {
    return fallback.get(name) ?? localStorage.getItem(name);
  } catch {
    return fallback.get(name) ?? "unavailable";
  }
}
export function hideChanges(root: string) {
  const name = key(root);
  const marker = crypto.randomUUID();
  try {
    localStorage.setItem(name, marker);
    fallback.delete(name);
  } catch {
    fallback.set(name, marker);
  }
}
export function clearHiddenChanges(root: string, marker: string) {
  if (hiddenChanges(root) !== marker) return;
  try {
    localStorage.removeItem(key(root));
    fallback.delete(key(root));
  } catch {}
}
