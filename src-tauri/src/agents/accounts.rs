use super::context::Provider;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;

const DEFAULT: &str = "default";
const INVALID: &str =
    "Use 1-32 lowercase letters, digits, hyphens or underscores. Start with a letter or digit.";
const UNAVAILABLE: &str = "Cannot open the local account directory. Check its permissions.";

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Profiles {
    codex: Option<String>,
    claude: Option<String>,
}

impl Default for Profiles {
    fn default() -> Self {
        Self {
            codex: Some(DEFAULT.into()),
            claude: Some(DEFAULT.into()),
        }
    }
}

fn root() -> Result<PathBuf, String> {
    std::env::var_os("SHED_ACCOUNTS")
        .map(PathBuf::from)
        .or_else(|| std::env::home_dir().map(|p| p.join(".shed/accounts")))
        .filter(|p| p.is_absolute())
        .ok_or(UNAVAILABLE.into())
}

fn directory(path: &Path) -> Result<(), String> {
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder
        .recursive(true)
        .create(path)
        .map_err(|_| UNAVAILABLE)?;
    if path.is_symlink() || !path.is_dir() {
        return Err(UNAVAILABLE.into());
    }
    Ok(())
}

fn validate(name: &str) -> Result<(), String> {
    if name.len() > 32
        || !name
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphanumeric)
        || !name
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-' || c == b'_')
    {
        return Err(INVALID.into());
    }
    Ok(())
}

fn name(provider: Provider) -> &'static str {
    match provider {
        Provider::Codex => "codex",
        Provider::Claude => "claude",
    }
}

fn location(
    root: &Path,
    provider: Provider,
    profile: &str,
    create: bool,
) -> Result<Option<PathBuf>, String> {
    validate(profile)?;
    if profile == DEFAULT {
        return Ok(None);
    }
    let base = root.join(name(provider));
    let path = base.join(format!("account-{profile}"));
    for part in [root, &base, &path] {
        if create {
            directory(part)?;
        }
        if part.is_symlink() || !part.is_dir() {
            return Err(
                "Missing local account. Create it and sign in on this device first.".into(),
            );
        }
    }
    Ok(Some(path))
}

fn apply(cmd: &mut Command, provider: Provider, home: &Path) {
    for var in [
        "CODEX_HOME",
        "CLAUDE_CONFIG_DIR",
        "CODEX_API_KEY",
        "OPENAI_API_KEY",
        "OPENAI_BASE_URL",
        "OPENAI_ORG_ID",
        "OPENAI_PROJECT_ID",
        "ANTHROPIC_API_KEY",
        "ANTHROPIC_AUTH_TOKEN",
        "ANTHROPIC_BASE_URL",
        "CLAUDE_CODE_OAUTH_TOKEN",
        "CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR",
        "CLAUDE_CODE_USE_BEDROCK",
        "CLAUDE_CODE_USE_VERTEX",
        "CLAUDE_CODE_USE_FOUNDRY",
        "CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR",
        "CLAUDECODE",
    ] {
        cmd.env_remove(var);
    }
    cmd.env(
        match provider {
            Provider::Codex => "CODEX_HOME",
            Provider::Claude => "CLAUDE_CONFIG_DIR",
        },
        home,
    );
}

impl Profiles {
    pub fn get(&self, provider: Provider) -> Result<&str, String> {
        match provider {
            Provider::Codex => &self.codex,
            Provider::Claude => &self.claude,
        }
        .as_deref()
        .ok_or_else(|| {
            format!(
                "No {} account mapped for this member on the runner.",
                name(provider)
            )
        })
    }
    pub fn configure(
        &self,
        cmd: &mut Command,
        provider: Provider,
    ) -> Result<Option<PathBuf>, String> {
        let home = location(&root()?, provider, self.get(provider)?, false)?;
        if let Some(path) = &home {
            apply(cmd, provider, path);
        }
        Ok(home)
    }
}

fn load(root: &Path) -> Result<Profiles, String> {
    match fs::read(root.join("active.json")) {
        Ok(data) => {
            serde_json::from_slice(&data).map_err(|_| "Cannot read local account selection.".into())
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Profiles::default()),
        Err(_) => Err(UNAVAILABLE.into()),
    }
}

pub(super) fn selected() -> Result<Profiles, String> {
    load(&root()?)
}

fn accounts(root: &Path, args: &Value) -> Result<Value, String> {
    let mut active = load(root)?;
    if let Some(profile) = args.get("profile") {
        let provider: Provider =
            serde_json::from_value(args["provider"].clone()).map_err(|_| "Unknown provider")?;
        let profile = profile.as_str().ok_or(INVALID)?;
        location(root, provider, profile, args["create"] == true)?;
        match provider {
            Provider::Codex => active.codex = Some(profile.into()),
            Provider::Claude => active.claude = Some(profile.into()),
        }
        directory(root)?;
        let mut file = tempfile::NamedTempFile::new_in(root).map_err(|_| UNAVAILABLE)?;
        file.write_all(&serde_json::to_vec(&active).map_err(|_| UNAVAILABLE)?)
            .map_err(|_| UNAVAILABLE)?;
        file.persist(root.join("active.json"))
            .map_err(|_| UNAVAILABLE)?;
    }
    let list = |provider: Provider| {
        let mut names = vec![DEFAULT.to_string()];
        if let Ok(entries) = fs::read_dir(root.join(name(provider))) {
            for entry in entries.flatten() {
                if let Some(profile) = entry.file_name().to_string_lossy().strip_prefix("account-")
                {
                    if profile != DEFAULT && location(root, provider, profile, false).is_ok() {
                        names.push(profile.into());
                    }
                }
            }
        }
        names[1..].sort();
        names
    };
    Ok(json!({"active":active, "codex":list(Provider::Codex), "claude":list(Provider::Claude)}))
}

pub(super) fn manage(args: &Value) -> Result<Value, String> {
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = LOCK.lock().map_err(|_| UNAVAILABLE)?;
    accounts(&root()?, args)
}

pub(crate) fn auth(provider: &str, profile: &str, op: &str) -> Result<Command, String> {
    let provider = match provider {
        "codex" => Provider::Codex,
        "claude" => Provider::Claude,
        _ => return Err("Choose codex or claude.".into()),
    };
    if !matches!(op, "login" | "logout") {
        return Err("Invalid sign-in operation".into());
    }
    let mut cmd = super::process::cli(provider)?;
    if let Some(home) = location(&root()?, provider, profile, op == "login")? {
        apply(&mut cmd, provider, &home);
    }
    super::process::configure(&mut cmd);
    cmd.current_dir(std::env::home_dir().ok_or(UNAVAILABLE)?);
    if provider == Provider::Claude {
        cmd.arg("auth");
    }
    cmd.arg(op);
    Ok(cmd)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn separate_profiles_and_no_fallback() {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path();
        for bad in [
            "../bad",
            "ab.x",
            "",
            "a\u{2603}",
            "-oops",
            "UPPER",
            "default ",
        ] {
            assert!(location(base, Provider::Codex, bad, true).is_err());
        }
        let pick = json!({"provider":"claude","profile":"alice","create":true});
        accounts(base, &pick).unwrap();
        let other = json!({"provider":"codex","profile":"alice","create":true});
        let state = accounts(base, &other).unwrap();
        assert_eq!(state["active"]["claude"], "alice");
        assert_eq!(state["active"]["codex"], "alice");
        assert_eq!(state["codex"], json!(["default", "alice"]));
        let one = location(base, Provider::Codex, "alice", false)
            .unwrap()
            .unwrap();
        let two = location(base, Provider::Claude, "alice", false)
            .unwrap()
            .unwrap();
        assert_ne!(one, two);
        assert!(location(base, Provider::Codex, "missing", false).is_err());
        assert!(location(base, Provider::Codex, "default", false)
            .unwrap()
            .is_none());
        let restricted: Profiles = serde_json::from_value(json!({"codex":"alice"})).unwrap();
        assert!(restricted.get(Provider::Claude).is_err());
        let mut cmd = Command::new("fixture");
        cmd.env("OPENAI_API_KEY", "fixture");
        apply(&mut cmd, Provider::Codex, &one);
        let env: std::collections::HashMap<_, _> = cmd.get_envs().collect();
        assert_eq!(env[std::ffi::OsStr::new("OPENAI_API_KEY")], None);
        assert_eq!(
            env[std::ffi::OsStr::new("CODEX_HOME")],
            Some(one.as_os_str())
        );
    }
}
