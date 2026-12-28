export function powerShellScript(command?: string) {
  const script = command?.trim();
  if (
    !script ||
    !/^(?:&\s*)?(?:"[^"]+\.ps1"|'[^']+\.ps1'|[^\s"'|;&]+\.ps1)(?:\s|$)/i.test(
      script,
    )
  )
    return;
  const invoke = script.replace(/^&\s*/, "");
  const path = invoke.replace(
    /^(["']?)(?![a-z]:|[~$]|\.{1,2}[\\/]|[\\/"'])/i,
    "$1.\\",
  );
  return [
    "if (!(Get-ExecutionPolicy -List | Where-Object ExecutionPolicy -ne Undefined)) { Set-ExecutionPolicy -Scope Process -ExecutionPolicy RemoteSigned -Force -ErrorAction Stop }",
    "& " + path,
    "if (!$?) { if ($LASTEXITCODE) { exit $LASTEXITCODE }; exit 1 }",
  ].join("\n");
}
