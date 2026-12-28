use regex::Regex;
use std::sync::LazyLock;

pub(super) fn clean(text: &str, limit: usize) -> String {
    static PEM: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
            r"(?is)-----BEGIN [^-\n]*PRIVATE KEY-----.*?(?:-----END [^-\n]*PRIVATE KEY-----|\z)",
        )
        .unwrap()
    });
    static VALUES: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
        r#"(?imx)
        (?:set-)?cookie["']?[\x20\t]*[:=][^\r\n]* | (?P<key>
           (?:authorization|bearer|api[_-]?key|password|passwd|secret|token)
           ["']?[\x20\t]*(?:[:=][\x20\t]*|[\x20\t]+)(?:(?:bearer|basic)[\x20\t]+)?
        )
        (?:
            "(?:\\.|[^"\\\r\n])*(?:"|$|\r)
            |'(?:\\.|[^'\\\r\n])*(?:'|\r|$)
            |\[redacted\]|[^\s"',;&}\]]+
        )
        |
        \b(?:sk-(?:proj-|ant-|[a-z0-9_-]{9})|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|eyJ[a-z0-9_-]{8})[a-z0-9._+/=-]*
        |
        (?:https?|ssh)://[^/\s:]+:[^/\s@]+@
        "#,
    ).unwrap()
    });
    let prefix = &text[..text.floor_char_boundary(limit.saturating_add(4096))];
    let no_key = PEM.replace_all(prefix, "[redacted]");
    let replaced = VALUES.replace_all(&no_key, "${key}[redacted]");
    if replaced.len() > limit || prefix.len() < text.len() {
        let marker = " [truncated]";
        let end = replaced.floor_char_boundary(limit.saturating_sub(marker.len()));
        return format!("{}{}", &replaced[..end], marker);
    }
    replaced.into_owned()
}
