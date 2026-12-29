export const runnerScopes = ["actions", "agents", "both"] as const;
export type RunnerScope = (typeof runnerScopes)[number];
export const validScope = (scope: unknown): scope is RunnerScope =>
  runnerScopes.some((value) => value === scope);
export const allowed = (scope: RunnerScope, kind: "action" | "agent") =>
  scope === "both" || scope === kind + "s";
