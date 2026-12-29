import { projectUrl, type Config } from "../sync/client";
import type { Workspace } from "./session";

export type ProjectRef = {
  id: string;
  path: string;
  server?: string;
  projectId?: string;
  title?: string;
  offline?: boolean;
};

export function recent(): ProjectRef[] {
  const saved = JSON.parse(localStorage.getItem("projects") || "[]");
  return saved.map((item: string | ProjectRef) =>
    typeof item === "string" ? { id: item, path: item } : item,
  );
}

export function projectLabel(ref: ProjectRef) {
  if (!ref.server) return "This computer";
  const url = new URL(ref.server);
  return (
    url.host +
    (url.pathname === "/" ? "" : url.pathname) +
    (ref.offline ? " (offline)" : "")
  );
}

export function profileFor(
  path: string,
  config?: Config,
  list = recent(),
  legacy?: Config,
) {
  if (!config) {
    const local = list.find((p) => p.path === path && !p.server);
    return (
      local?.id ??
      (list.some((p) => p.id === path && p.server)
        ? JSON.stringify(["local", path])
        : path)
    );
  }
  const server = projectUrl(config.url, "");
  if (
    legacy?.projectId === config.projectId &&
    legacy &&
    projectUrl(legacy.url, "") === server
  )
    return path;
  return (
    list.find(
      (p) =>
        p.path === path &&
        p.server === server &&
        p.projectId === config.projectId,
    )?.id ?? JSON.stringify(["team", path, server, config.projectId])
  );
}

export function describeProject(ws: Workspace): ProjectRef {
  const c = ws.p.config;
  const previous = recent().find((p) => p.id === ws.id);
  if (!c && previous?.server && ws.id !== ws.key)
    return { ...previous, offline: true };
  return {
    id: ws.id,
    path: ws.key,
    server: c && projectUrl(c.url, ""),
    projectId: c?.projectId,
    title: ws.session?.project.name || previous?.title,
  };
}

export function selectProject(ws: Workspace) {
  const ref = describeProject(ws);
  const items = [ref, ...recent().filter((p) => p.id !== ref.id)];
  localStorage.setItem("projects", JSON.stringify(items));
  localStorage.setItem("last", ref.id);
}

export function forgetProject(id: string) {
  localStorage.setItem(
    "projects",
    JSON.stringify(recent().filter((p) => p.id !== id)),
  );
  if (localStorage.getItem("last") === id) localStorage.removeItem("last");
}

export function lastProject() {
  const id = localStorage.getItem("last");
  return id
    ? (recent().find((p) => p.id === id) ?? { id, path: id })
    : undefined;
}
