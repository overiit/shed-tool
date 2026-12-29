import { projectUrl, type Config } from "../sync/client";
import type { Workspace } from "./session";
import { leaf } from "./native";
import { serverName } from "./server-labels";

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
  const alias = serverName(ref.server);
  return (
    (alias ? alias + " / " : "") +
    url.host +
    (url.pathname === "/" ? "" : url.pathname) +
    (ref.offline ? " (offline)" : "")
  );
}
export function projectName(ref: ProjectRef) {
  return (ref.server && ref.title) || leaf(ref.path);
}
export function projectLocation(ref: ProjectRef, compact = false) {
  if (!ref.server) return projectLabel(ref);
  return (
    (ref.offline ? "Offline" : "Team") +
    " / " +
    ((compact && serverName(ref.server)) ||
      projectLabel({ ...ref, offline: false }))
  );
}
export function visibleProfiles(projects: Workspace[], items = recent()) {
  return items.map((ref) => {
    const ws = projects.find((w) => w.id === ref.id);
    if (!ws || !ref.server) return ref;
    return {
      ...ref,
      title:
        ws.session?.storage === "Offline"
          ? ref.title
          : ws.session?.project.name || ref.title,
      offline:
        ws.status.startsWith("Offline") ||
        ws.status === "Disconnected" ||
        ws.status === "Local",
    };
  });
}

export function profileFor(
  path: string,
  config?: Config,
  list = recent(),
  legacy?: Pick<Config, "url" | "projectId">,
) {
  if (!config) {
    const local = list.find(
      (p) => p.path === path && !p.server && !(legacy && p.id === path),
    );
    return (
      local?.id ??
      (legacy || list.some((p) => p.id === path && p.server)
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
  const c = ws.p.config || ws.p.previousLink;
  const previous = recent().find((p) => p.id === ws.id);

  return {
    id: ws.id,
    path: ws.key,
    server: c && projectUrl(c.url, ""),
    offline: !!c && !ws.p.config,
    projectId: c?.projectId,
    title:
      ws.session?.storage === "Offline"
        ? previous?.title
        : ws.session?.project.name || previous?.title,
  };
}

export function rememberName(config: Config, name: string) {
  const server = projectUrl(config.url, "");
  const items = recent();
  let changed = false;
  for (const item of items) {
    if (
      item.server === server &&
      item.projectId === config.projectId &&
      item.title !== name
    ) {
      item.title = name;
      changed = true;
    }
  }
  if (changed) localStorage.setItem("projects", JSON.stringify(items));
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
