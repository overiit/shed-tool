use super::{
    accounts::{selected, Profiles},
    context::{Provider, Request},
    launch, process,
};
use serde_json::{json, Value};

const MESSAGE: &str = "Reply only with Ready. Do not use tools.";
const CHANGED: &str = "The active profile changed. Check again before sending.";

fn provider(args: &Value) -> Result<Provider, String> {
    serde_json::from_value(args["provider"].clone())
        .map_err(|_| "Choose Codex or Claude Code.".into())
}

pub(super) fn status(args: &Value) -> Result<Value, String> {
    let provider = provider(args)?;
    let mut state = process::details(provider, &selected()?);
    if state["missingFlags"].as_array().is_some_and(|missing| {
        !process::check_flags(provider)
            .iter()
            .any(|flag| missing.iter().any(|m| m == *flag))
    }) {
        state["testMessage"] = json!(MESSAGE);
    }
    Ok(state)
}

fn request(args: &Value, profiles: Profiles) -> Result<Request, String> {
    if args["approved"] != true || args["message"] != MESSAGE {
        return Err("Review the test message before sending.".into());
    }
    let id = args["id"]
        .as_str()
        .filter(|v| v.starts_with("check-") && v.len() <= 64)
        .ok_or("Missing check ID.")?;
    let provider = provider(args)?;
    if args["profile"] != profiles.get(provider)? {
        return Err(CHANGED.into());
    }
    let mut req: Request =
        serde_json::from_value(json!({"id":id,"provider":args["provider"],"prompt":MESSAGE}))
            .map_err(|_| "Invalid connection test.")?;
    req.prepare_title()?;
    req.connection_test = true;
    req.accounts = Some(profiles);
    Ok(req)
}

fn help(error: &str) -> Value {
    let lower = error.to_lowercase();
    let has = |words: &[&str]| words.iter().any(|w| lower.contains(w));
    if has(&[
        "quota",
        "billing",
        "rate limit",
        "usage limit",
        "credit",
        "429",
    ]) {
        json!({"error":"Check your plan or usage limits with the provider before retrying."})
    } else if has(&[
        "authentication",
        "unauthorized",
        "expired credentials",
        "sign in",
        "login",
        "401",
        "403",
    ]) {
        json!({"signIn":true,"error":"Check your sign-in and account permissions, then try again."})
    } else if has(&[
        "lacks --",
        "update the cli",
        "cli was not found",
        "cli did not respond",
    ]) {
        json!({"error":"Install or update the command line tool, restart Shed and check again."})
    } else {
        json!({"error":"No reply. Check your internet connection, service status and tool version before retrying."})
    }
}

pub(super) fn check(args: &Value) -> Result<Value, String> {
    let req = request(args, selected()?)?;
    let dir = tempfile::tempdir().map_err(|_| "Could not create an empty test folder.")?;
    let result = match launch(dir.path(), req, &|_| {}, process::prepare) {
        Ok(value) => value,
        Err(e) => return Ok(help(&e)),
    };
    if result["cancelled"] == true {
        return Ok(json!({"cancelled":true}));
    }
    if result["text"].as_str().is_none_or(|t| t.trim().is_empty()) {
        return Ok(help(""));
    }
    Ok(json!({"received":true}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn explicit_test_uses_only_fixed_message() {
        let mut args = json!({"id":"check-123","provider":"codex","profile":"default","approved":true,"message":MESSAGE,"history":["private"],"attachments":["secret"],"prompt":"hello","subagents":true,"model":"other","accounts":{"codex":"a"}});
        let dir = tempfile::tempdir().unwrap();
        for provider in ["codex", "claude"] {
            args["provider"] = json!(provider);
            let req = request(&args, Profiles::default()).unwrap();
            assert!(req.read_only && req.naming && req.connection_test && !req.subagents);
            assert!(req.choice.model.is_none());
            assert!(req.attachments.is_empty() && req.history.is_empty());
            assert_eq!(
                req.accounts.as_ref().unwrap().get(req.provider).unwrap(),
                "default"
            );
            let context = req.prepare(dir.path()).unwrap();
            assert!(context.images.is_empty());
            assert_eq!(context.input, MESSAGE);
        }
        for (field, bad) in [
            ("profile", json!("changed")),
            ("provider", json!("custom")),
            ("message", json!("different")),
            ("approved", Value::Null),
            ("id", json!("")),
        ] {
            let mut invalid = args.clone();
            invalid[field] = bad;
            assert!(request(&invalid, Profiles::default()).is_err());
        }
    }
    #[test]
    fn never_forward_raw_provider_errors() {
        assert!(!help("model not found").to_string().contains("Install"));
        assert_eq!(help("401")["signIn"], true);
        assert!(help("billing")["signIn"].is_null());
        for error in [
            "bad login SECRET",
            "quota exceeded SECRET",
            "lacks --permission-prompts SECRET",
            "SECRET",
        ] {
            assert!(!help(error).to_string().contains("SECRET"));
        }
    }
}
