export type ProviderName = "codex" | "claude";
type Profiles = Partial<Record<ProviderName, string>>;
const member = /^(owner|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/;
export const validProfile = (name: string) =>
  /^[a-z0-9][a-z0-9_-]{0,31}$/.test(name);
export function runnerAccounts(specs: string[]) {
  if (!Array.isArray(specs) || specs.length > 128)
    throw Error("Supply up to 128 account mappings.");
  const byMember = new Map<string, Profiles>();
  for (const spec of specs) {
    const mapping =
      typeof spec === "string" && /^([^:]+):(codex|claude)=(.+)$/.exec(spec);
    if (!mapping || !member.test(mapping[1]) || !validProfile(mapping[3]))
      throw Error(
        "Use --account MEMBER_ID:codex=NAME or --account MEMBER_ID:claude=NAME.",
      );
    const [, id, provider, profile] = mapping;
    const accounts = byMember.get(id) ?? {};
    if (provider in accounts) throw Error("Duplicate account mapping.");
    accounts[provider as ProviderName] = profile;
    byMember.set(id, accounts);
  }
  return (sender: string, request: Record<string, unknown>) => {
    const accounts =
      byMember.get(sender) ??
      (sender === "owner" ? { codex: "default", claude: "default" } : {});
    const provider = request.provider;
    if ((provider !== "codex" && provider !== "claude") || !accounts[provider])
      throw Error(
        "No local account mapped for this member and provider. Ask the runner operator to set --account.",
      );
    return { ...request, accounts };
  };
}
