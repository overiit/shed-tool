use super::context::{attachment_path, display};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};

fn home_pattern(home: &str) -> Option<regex::Regex> {
    if home.len() <= 3 {
        return None;
    }
    let unix = home.replace('\\', "/");
    let mut aliases = vec![home.replace('\\', "\\\\"), home.to_owned(), unix.clone()];
    let drive = unix.as_bytes()[0].is_ascii_alphabetic() && unix[1..].starts_with(":/");
    if drive {
        for mount in ["", "/mnt"] {
            aliases.push(format!("{mount}/{}{}", &unix[..1], &unix[2..]));
        }
    }
    aliases.sort();
    aliases.dedup();
    let paths = aliases
        .iter()
        .map(|s| regex::escape(s))
        .collect::<Vec<_>>()
        .join("|");
    regex::RegexBuilder::new(&format!(r#"(^|[\s"'=(])(?:{paths})($|[\\/\s"':;,)])"#))
        .case_insensitive(drive || cfg!(windows))
        .build()
        .ok()
}

pub(super) fn hide_home(text: String) -> String {
    static HOME: std::sync::LazyLock<Option<regex::Regex>> = std::sync::LazyLock::new(|| {
        std::env::home_dir().and_then(|path| home_pattern(&display(&path)))
    });
    match &*HOME {
        Some(pattern) => pattern.replace_all(&text, "$1~$2").into_owned(),
        None => text,
    }
}

fn command_label(command: &str) -> &str {
    // Drop inline patches before truncation, including long pipelines.
    static EDIT: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(
            r#"(?i)(?:^|[|\s"'/\\])shed(?:\.exe)?["']?\s+edit(?:\s+(--dry-run))?(?:$|[\s"'])"#,
        )
        .unwrap()
    });
    match EDIT.captures(command) {
        Some(found) if found.get(1).is_some() => "shed edit --dry-run",
        Some(_) => "shed edit",
        None => command,
    }
}

#[test]
fn edit_activity_omits_patch_data() {
    assert_eq!(
        command_label(&format!(
            "echo {} | shed edit --dry-run -",
            "private".repeat(500)
        )),
        "shed edit --dry-run"
    );
    assert_eq!(command_label("shed.exe edit '[{}]'"), "shed edit");
    assert_eq!(command_label("shed read example"), "shed read example");
}

fn activity_path(root: &Path, path: &str) -> String {
    let source = Path::new(path);
    if !source.is_absolute() {
        return path.to_string();
    }
    let normalized = display(source);
    let absolute = Path::new(&normalized);
    if let Ok(local) = absolute.strip_prefix(display(root)) {
        if local
            .components()
            .all(|c| matches!(c, std::path::Component::Normal(_)))
        {
            return display(local);
        }
    }
    absolute
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
}

fn matching_media(left: &Path, right: &Path) -> std::io::Result<bool> {
    use std::io::Read;
    let mut a = fs::File::open(left)?;
    let mut b = fs::File::open(right)?;
    let mut size = a.metadata()?.len();
    if size != b.metadata()?.len() {
        return Ok(false);
    }
    let mut x = [0; 8192];
    let mut y = [0; 8192];
    while size > 0 {
        let n = size.min(x.len() as u64) as usize;
        a.read_exact(&mut x[..n])?;
        b.read_exact(&mut y[..n])?;
        if x[..n] != y[..n] {
            return Ok(false);
        }
        size -= n as u64;
    }
    Ok(true)
}

#[derive(Default)]
struct Generation {
    id: String,
    call: String,
    filename: Option<String>,
}

pub(super) struct Stream<'a> {
    pub codex_home: Option<PathBuf>,
    pub concepts: bool,
    previews: Vec<Value>,
    generations: Vec<Generation>,
    id: &'a str,
    root: &'a Path,
    read_only: bool,
    emit: &'a dyn Fn(Value),
    thread: String,
    text: String,
    final_start: usize,
    media: Vec<String>,
    usage: Value,
    message: String,
    delta: HashMap<String, BTreeMap<u64, String>>,
    current: String,
    exit: Option<i64>,
    remaining: usize,
    tools: HashMap<String, (String, Option<String>)>,
    final_error: Option<String>,
    warning: Option<String>,
    done: bool,
}

fn field<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or_default()
}
pub(super) fn small(text: &str) -> String {
    super::redact::clean(text, 500)
}
impl<'a> Stream<'a> {
    pub fn new(id: &'a str, root: &'a Path, read_only: bool, emit: &'a dyn Fn(Value)) -> Self {
        Self {
            codex_home: None,
            concepts: false,
            previews: vec![],
            generations: vec![],
            id,
            root,
            read_only,
            emit,
            thread: String::new(),
            text: String::new(),
            final_start: 0,
            media: vec![],
            usage: Value::Null,
            message: String::new(),
            delta: HashMap::new(),
            current: String::new(),
            exit: None,
            remaining: 512 * 1024,
            tools: HashMap::new(),
            final_error: None,
            warning: None,
            done: false,
        }
    }
    fn activity(&mut self, kind: &str, text: &str, status: &str) {
        let detail = if kind == "subagent" && text.len() > 500 {
            text
        } else {
            ""
        };
        self.report(kind, text, status, detail);
    }
    fn report(&mut self, kind: &str, text: &str, status: &str, detail: &str) {
        let summary = hide_home(small(text));
        let mut event = json!({"type":kind,"id":self.id,"text":summary,"status":small(status)});
        if !self.current.is_empty() {
            event["callId"] = json!(self.current);
        }
        if let Some(exit) = self.exit {
            event["exitCode"] = json!(exit);
        }
        if self.remaining >= 64 && !detail.is_empty() {
            let result = super::redact::clean(detail, self.remaining.min(16 * 1024));
            self.remaining -= result.len();
            event["detail"] = Value::String(result);
        }
        (self.emit)(event);
    }
    fn result(&mut self, kind: &str, text: &str, status: &str, content: &Value) {
        if let Some(output) = content.as_str() {
            return self.report(kind, text, status, output);
        }
        let mut output = String::new();
        for part in content
            .as_array()
            .into_iter()
            .flatten()
            .filter(|item| item["type"] == "text")
        {
            let body = field(part, "text");
            let remaining = 24 * 1024 - output.len();
            output.push_str(&body[..body.floor_char_boundary(remaining.min(body.len()))]);
            if output.len() >= 24 * 1024 {
                break;
            }
            output.push('\n');
        }
        self.report(kind, text, status, &output);
    }
    fn append(&mut self, text: &str, paragraph: bool) {
        if text.is_empty() {
            return;
        }
        let mut fragment = String::new();
        if paragraph && !self.text.is_empty() && !self.text.ends_with('\n') {
            fragment.push_str("\n\n")
        }
        if paragraph && !self.text.is_empty() {
            let previous = self.text[self.final_start..].trim();
            if !previous.is_empty() {
                (self.emit)(
                    json!({"id":self.id,"type":"update","text":hide_home(super::redact::clean(previous,16000))}),
                );
            }
            self.final_start = self.text.len() + fragment.len();
        }
        fragment.push_str(text);
        self.text.push_str(&fragment);
        (self.emit)(json!({"type":"text","id":self.id,"text":fragment,"messageStart":paragraph}));
    }
    fn complete(&mut self, usage: &Value) {
        self.done = true;
        self.usage = usage.clone();
        if usage.is_object() {
            (self.emit)(json!({"type":"usage","id":self.id,"text":"Usage","usage":usage}));
        }
    }
    fn codex_item(&mut self, item: &Value, phase: &str) {
        let kind = field(item, "type");
        if (kind == "warning" || (kind == "error" && field(item, "severity") == "warning"))
            && field(item, "message").starts_with("Under-development features enabled: prefer_mxc.")
        {
            return;
        }
        let done = phase == "item.completed";
        let status = match field(item, "status") {
            "" if done => "completed",
            "" => "running",
            s => s,
        };
        match kind {
            "agent_message" if !done => {}
            "reasoning" => {}
            "tool_call" => {
                let name = field(item, "tool");
                if !matches!(name, "" | "exec" | "exec_command" | "write_stdin") {
                    self.activity("tool", name, status)
                }
            }
            "agent_message" => self.append(field(item, "text"), true),
            "collab_tool_call" => {
                let agents = item["receiver_thread_ids"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .collect::<Vec<_>>()
                    .join(", ");
                self.activity(
                    "subagent",
                    &format!("{} {agents}", field(item, "tool")),
                    status,
                );
                if done {
                    if let Some(states) = item["agents_states"].as_object() {
                        for (id, state) in states {
                            self.activity(
                                "subagent",
                                &format!("{id}: {}", field(state, "message")),
                                field(state, "status"),
                            );
                        }
                    }
                }
            }
            "file_change" => {
                for change in item["changes"].as_array().into_iter().flatten() {
                    let path = field(change, "path");
                    self.activity(
                        "tool",
                        &format!(
                            "{} {}",
                            field(change, "kind"),
                            activity_path(self.root, path)
                        ),
                        status,
                    );
                    if done {
                        self.link(path)
                    }
                }
            }
            "mcp_tool_call" => self.result(
                "tool",
                &format!("{} / {}", field(item, "server"), field(item, "tool")),
                status,
                &item["result"]["content"],
            ),
            "command_execution" => self.report(
                "tool",
                command_label(field(item, "command")),
                status,
                field(item, "aggregated_output"),
            ),
            "image_generation" | "image_generation_call" => {
                self.activity("tool", "Generate image", status);
                if self.concepts {
                    self.record_generation(item, phase);
                    return;
                }
                if done {
                    for k in ["saved_path", "path", "output_path"] {
                        self.link(field(item, k))
                    }
                }
            }
            "web_search" => {
                self.activity("tool", &format!("Search {}", field(item, "query")), status)
            }
            "error" => self.activity("error", field(item, "message"), status),
            "todo_list" => self.activity("tool", "Update plan", status),
            _ => self.activity("tool", item["name"].as_str().unwrap_or(kind), status),
        }
    }
    fn claude_item(&mut self, v: &Value) {
        let sub = v["parent_tool_use_id"].is_string();
        let kind = if sub { "subagent" } else { "tool" };
        for item in v["message"]["content"].as_array().into_iter().flatten() {
            match field(item, "type") {
                "text" if sub => self.activity("subagent", field(item, "text"), "message"),
                "text" => {
                    let text = field(item, "text");
                    let id = v["message"]["id"].as_str().unwrap_or(&self.message);
                    let previous = self.delta.get(id).or_else(|| {
                        if self.message.is_empty() {
                            self.delta.get("")
                        } else {
                            None
                        }
                    });
                    let seen = previous
                        .into_iter()
                        .flat_map(|blocks| blocks.values())
                        .filter(|s| text.starts_with(s.as_str()))
                        .map(String::len)
                        .max()
                        .unwrap_or(0);
                    self.append(&text[seen..], seen == 0)
                }
                "tool_use" => {
                    let tool = field(item, "name");
                    if let Some(id) = item["id"].as_str() {
                        let file = if matches!(tool, "Write" | "Edit") {
                            item["input"]["file_path"].as_str().map(str::to_string)
                        } else {
                            None
                        };
                        self.tools.insert(id.to_string(), (tool.to_string(), file));
                    }
                    self.current = field(item, "id").to_owned();
                    let label = item["input"]["file_path"]
                        .as_str()
                        .map(|p| activity_path(self.root, p));
                    let detail = label
                        .as_deref()
                        .or_else(|| {
                            if let Some(command) = item["input"]["command"].as_str() {
                                if command.contains("shed ") || command.contains("shed.exe") {
                                    return Some(command_label(command));
                                }
                            }
                            ["description", "command", "pattern"]
                                .iter()
                                .find_map(|k| item["input"][k].as_str())
                        })
                        .unwrap_or_default();
                    self.activity(
                        if matches!(tool, "Agent" | "Task") {
                            "subagent"
                        } else {
                            kind
                        },
                        &format!("{tool} {detail}"),
                        "running",
                    )
                }
                "tool_result" => {
                    let id = field(item, "tool_use_id");
                    self.current = id.to_owned();
                    let (name, path) = self
                        .tools
                        .remove(id)
                        .unwrap_or_else(|| (id.to_string(), None));
                    let failed = item["is_error"] == true;
                    self.result(
                        if matches!(name.as_str(), "Agent" | "Task") {
                            "subagent"
                        } else {
                            kind
                        },
                        &name,
                        if failed { "failed" } else { "completed" },
                        &item["content"],
                    );
                    if let Some(path) = path.filter(|_| !failed) {
                        self.link(&path)
                    }
                }
                _ => {}
            }
            self.current.clear();
        }
    }
    pub fn event(&mut self, v: Value) {
        let phase = field(&v, "type");
        match phase {
            "thread.started" => self.thread = field(&v, "thread_id").to_string(),
            "item.started" | "item.updated" | "item.completed" => {
                self.current = field(&v["item"], "id").to_owned();
                self.exit = v["item"]["exit_code"].as_i64();
                self.codex_item(&v["item"], phase);
                self.current.clear();
                self.exit = None;
            }
            "turn.completed" => self.complete(&v["usage"]),
            "turn.failed" => self.final_error = Some(small(field(&v["error"], "message"))),
            "error" => {
                let message = small(field(&v, "message"));
                self.activity("error", &message, "warning");
                self.warning = Some(message)
            }
            "stream_event" if !v["parent_tool_use_id"].is_string() => {
                let e = &v["event"];
                if field(e, "type") == "message_start" {
                    self.message = field(&e["message"], "id").to_string();
                    self.delta.remove(&self.message);
                }
                if field(&e["delta"], "type") == "text_delta" {
                    let i = e["index"].as_u64().unwrap_or(0);
                    let block = self
                        .delta
                        .entry(self.message.clone())
                        .or_default()
                        .entry(i)
                        .or_default();
                    let fragment = field(&e["delta"], "text");
                    let first = block.is_empty();
                    block.push_str(fragment);
                    self.append(fragment, first)
                }
            }
            "assistant" | "user" => self.claude_item(&v),
            "system" if field(&v, "subtype").starts_with("task_") => {
                let label = v["description"]
                    .as_str()
                    .or_else(|| v["summary"].as_str())
                    .unwrap_or("Task");
                self.activity("subagent", label, field(&v, "subtype"))
            }
            "result" => {
                if v["is_error"] == true {
                    self.final_error = Some(small(
                        v["result"]
                            .as_str()
                            .or_else(|| v["errors"][0].as_str())
                            .unwrap_or("Claude Code failed"),
                    ));
                } else if self.text.is_empty() {
                    self.append(field(&v, "result"), false)
                }
                let mut usage = v["usage"].clone();
                if let Some(cost) = v["total_cost_usd"].as_f64().filter(|n| *n >= 0.0) {
                    if !usage.is_object() {
                        usage = json!({});
                    }
                    usage["total_cost_usd"] = json!(cost);
                }
                self.complete(&usage)
            }
            _ => {}
        }
    }
    pub fn failure(&mut self, process_error: Option<String>) -> Option<String> {
        if self.done && process_error.is_none() {
            return self.final_error.take();
        }
        let reported = self.final_error.take().or_else(|| self.warning.take());
        match (reported, process_error) {
            (Some(reason), Some(detail)) if detail.contains('\n') => {
                Some(format!("{reason}\n{detail}"))
            }
            (Some(reason), _) => Some(reason),
            (_, Some(detail)) => Some(detail),
            _ => Some("Agent ended before completing the turn".into()),
        }
    }
    pub(super) fn captures(&mut self, dir: &Path) {
        if dir.is_symlink() || !dir.canonicalize().is_ok_and(|p| p.starts_with(self.root)) {
            return;
        }
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        let mut files: Vec<_> = entries
            .flatten()
            .filter(|f| f.file_type().is_ok_and(|t| t.is_file()) && is_media(&f.path()))
            .map(|f| f.path())
            .take(12)
            .collect();
        files.sort();
        for path in files {
            self.link(&display(&path));
        }
    }

    fn link(&mut self, value: &str) {
        let path = value.trim().trim_matches(['<', '>']).replace("%20", " ");
        if !is_media(Path::new(&path)) {
            return;
        }
        let Ok(file) = attachment_path(self.root, &path) else {
            return;
        };
        if !file.is_file() {
            return;
        }
        let Ok(rel) = file.strip_prefix(self.root) else {
            return;
        };
        let name = display(&file);
        if self.media.contains(&name) {
            return;
        }
        (self.emit)(json!({"id":self.id,"type":"media","text":display(rel),"path":name}));
        self.media.push(name)
    }
    fn record_generation(&mut self, item: &Value, phase: &str) {
        let id = field(item, "id");
        let call = field(item, "call_id");
        if id.is_empty() && call.is_empty() && phase != "item.completed" {
            return;
        }
        let index = self
            .generations
            .iter()
            .position(|g| (!id.is_empty() && g.id == id) || (!call.is_empty() && g.call == call))
            .unwrap_or(self.generations.len());
        if index >= 6 {
            return;
        }
        if index == self.generations.len() {
            self.generations.push(Generation {
                id: id.to_owned(),
                ..Default::default()
            });
        }
        let generation = &mut self.generations[index];
        if !call.is_empty() {
            generation.call = call.to_owned()
        }
        for key in ["saved_path", "path", "output_path"] {
            if let Some(name) = Path::new(field(item, key))
                .file_name()
                .and_then(|n| n.to_str())
            {
                generation.filename = Some(name.to_owned());
                break;
            }
        }
    }
    fn generated(&mut self, base: &Path) {
        if (self.read_only && !self.concepts)
            || (self.concepts && base.is_symlink())
            || self.thread.len() != 36
            || !self
                .thread
                .bytes()
                .all(|c| c.is_ascii_hexdigit() || c == b'-')
        {
            return;
        }
        let folder = base.join(&self.thread);
        if folder.is_symlink() {
            return;
        }
        let Ok(files) = fs::read_dir(folder) else {
            return;
        };
        if self.concepts {
            self.previews = concept_images(files, &self.generations);
            return;
        }
        for src in files.flatten() {
            if !src.file_type().is_ok_and(|t| t.is_file()) || !is_media(&src.path()) {
                continue;
            }
            if self
                .media
                .iter()
                .any(|name| matching_media(&src.path(), Path::new(name)).unwrap_or(false))
            {
                continue;
            }
            let dst = self.root.join(".shed").join("generated");
            if self.root.join(".shed").is_symlink()
                || dst.is_symlink()
                || fs::create_dir_all(&dst).is_err()
            {
                continue;
            }
            if !dst.canonicalize().is_ok_and(|p| p.starts_with(self.root)) {
                continue;
            }
            let mut path = dst.join(src.file_name());
            if path.exists() {
                if !path.is_symlink() && matching_media(&src.path(), &path).unwrap_or(false) {
                    self.link(&display(&path));
                    continue;
                }
                path = dst.join(format!(
                    "{}-{}",
                    self.thread,
                    src.file_name().to_string_lossy()
                ));
            }
            if let (Ok(mut source), Ok(mut target)) =
                (fs::File::open(src.path()), fs::File::create_new(&path))
            {
                if std::io::copy(&mut source, &mut target).is_ok() {
                    self.link(&display(&path))
                }
            }
        }
    }
    pub fn finish(mut self, cancelled: bool) -> Value {
        let text = std::mem::take(&mut self.text);
        for link in text.split("](").skip(1) {
            if let Some((path, _)) = link.split_once(')') {
                self.link(path)
            }
        }
        if !self.thread.is_empty() {
            if let Some(home) = super::process::codex_home(self.codex_home.as_deref()) {
                self.generated(&home.join("generated_images"))
            }
        }
        let answer = if self.done && !cancelled {
            &text[self.final_start..]
        } else {
            &text
        };
        json!({"id":self.id,"text":answer,"usage":self.usage,"media":self.media,"cancelled":cancelled,"concepts":self.previews})
    }
}

fn raster(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Some("jpg")
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        Some("webp")
    } else {
        None
    }
}

fn concept_images(files: fs::ReadDir, requests: &[Generation]) -> Vec<Value> {
    use std::io::Read;
    let mut budget = 16 * 1024 * 1024u64;
    let mut images = Vec::new();
    let mut slots: Vec<Option<PathBuf>> = vec![None; requests.len().max(1)];
    let allow_single =
        requests.is_empty() || (requests.len() == 1 && requests[0].filename.is_none());
    let mut single = None;
    let mut ambiguous = false;
    for file in files.flatten() {
        if !file.file_type().is_ok_and(|t| t.is_file()) {
            continue;
        }
        let path = file.path();
        let name = path.file_name().and_then(|n| n.to_str());
        let Some(stem) = path.file_stem().and_then(|n| n.to_str()) else {
            continue;
        };
        let index = requests.iter().position(|g| {
            if g.filename.is_some() {
                g.filename.as_deref() == name
            } else {
                g.id == stem || g.call == stem
            }
        });
        if (index.is_none() && (!allow_single || ambiguous))
            || !file.metadata().is_ok_and(|m| m.len() <= budget)
        {
            continue;
        }
        let mut header = [0; 12];
        if fs::File::open(&path)
            .and_then(|mut reader| reader.read_exact(&mut header))
            .is_ok()
            && raster(&header).is_some()
        {
            if let Some(index) = index {
                slots[index] = Some(path);
            } else {
                ambiguous = single.is_some();
                single = Some(path);
            }
        }
    }
    if allow_single && !ambiguous && slots[0].is_none() {
        slots[0] = single
    }
    for (index, path) in slots.into_iter().enumerate() {
        let Some(path) = path else { continue };
        if !path
            .symlink_metadata()
            .is_ok_and(|m| m.is_file() && m.len() <= budget)
        {
            continue;
        }
        let Ok(input) = fs::File::open(path) else {
            continue;
        };
        let mut bytes = Vec::new();
        if input.take(budget + 1).read_to_end(&mut bytes).is_err() || bytes.len() as u64 > budget {
            continue;
        }
        let Some(ext) = raster(&bytes) else { continue };
        budget -= bytes.len() as u64;
        images.push(
            json!({"name":format!("concept-{}.{}",index+1,ext),"data":STANDARD.encode(bytes)}),
        );
    }
    images
}
fn is_media(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|s| s.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase()
            .as_str(),
        "png"
            | "jpeg"
            | "jpg"
            | "webp"
            | "gif"
            | "avif"
            | "mp4"
            | "webm"
            | "mov"
            | "wav"
            | "ogg"
            | "mp3"
            | "m4a"
            | "flac"
            | "glb"
            | "blend"
            | "gltf"
            | "obj"
            | "stl"
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn home_labels_cover_bash_and_wsl() {
        let home = ["C:", "Users", "Example Person"].join("\\");
        let text =
            format!("cd {home} && cat /c/Users/Example Person/a /mnt/c/Users/Example Person/b");
        let pattern = home_pattern(&home).unwrap();
        assert_eq!(pattern.replace_all(&text, "$1~$2"), "cd ~ && cat ~/a ~/b");
        let other = format!("{home}t/x");
        assert_eq!(pattern.replace_all(&other, "$1~$2"), other);
        assert_eq!(pattern.replace_all(&home.to_lowercase(), "$1~$2"), "~");
    }
    #[test]
    fn activity_uses_relative_file_labels() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("kitchen");
        let rel = Path::new("models").join("cake.glb");
        assert_eq!(
            activity_path(&root, &display(&root.join(&rel))),
            display(&rel)
        );
        assert_eq!(
            activity_path(
                &root,
                &display(&temp.path().join("private").join("note.txt"))
            ),
            "note.txt"
        );
    }
    #[test]
    fn generated_images_are_scoped() {
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path().join("generated_images");
        let root = temp.path().join("repo");
        fs::create_dir(&root).unwrap();
        let root = root.canonicalize().unwrap();
        let id = "00000000-0000-0000-0000-000000000001";
        let folder = base.join(id);
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("img.png"), "ok").unwrap();
        fs::write(folder.join("unrelated.json"), "no").unwrap();
        let mut stream = Stream::new("test", &root, false, &|_| {});
        stream.event(json!({"type":"thread.started","thread_id":id}));
        stream.generated(&base);
        assert_eq!(stream.media.len(), 1);
        assert_eq!(fs::read_to_string(&stream.media[0]).unwrap(), "ok");
        fs::write(root.join("cup.png"), "ok").unwrap();
        let mut linked = Stream::new("test", &root, false, &|_| {});
        linked.thread = id.into();
        linked.link("cup.png");
        linked.generated(&base);
        assert_eq!(linked.media.len(), 1);
        assert!(linked.media[0].ends_with("cup.png"));
        fs::write(folder.join("img.png"), "different").unwrap();
        linked.generated(&base);
        assert_eq!(linked.media.len(), 2);
        let mut read = Stream::new("test", &root, true, &|_| {});
        read.thread = id.into();
        read.generated(&base);
        assert!(read.media.is_empty());
        assert!(read.previews.is_empty());
        let output = temp.path().join("readonly");
        fs::create_dir(&output).unwrap();
        let mut ideas = Stream::new("ideas", &output, true, &|_| {});
        ideas.thread = id.into();
        ideas.concepts = true;
        fs::write(folder.join("preview.png"), b"\x89PNG\r\n\x1a\nfragment").unwrap();
        ideas.generated(&base);
        assert!(ideas.media.is_empty());
        assert_eq!(ideas.previews.len(), 1);
        assert_eq!(ideas.previews[0]["name"], "concept-1.png");
        assert_eq!(fs::read_dir(output).unwrap().count(), 0);
    }
    #[test]
    fn parallel_concepts_follow_request_order_without_guessing() {
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path();
        let id = "00000000-0000-0000-0000-000000000001";
        let folder = base.join(id);
        fs::create_dir(&folder).unwrap();
        for i in 0..140 {
            fs::write(folder.join(format!("ignore-{i}.png")), "not an image").unwrap();
        }
        let mut stream = Stream::new("ideas", base, true, &|_| {});
        stream.thread = id.into();
        stream.concepts = true;
        fs::write(folder.join("call-b.png"), b"\x89PNG\r\n\x1a\nsecond").unwrap();
        fs::write(folder.join("call-b.json"), b"unrelated metadata").unwrap();
        stream.generated(base);
        assert_eq!(stream.previews.len(), 1);
        fs::write(folder.join("last.png"), b"\x89PNG\r\n\x1a\nfirst").unwrap();
        stream.generated(base);
        assert!(stream.previews.is_empty());
        for item in ["a", "b"] {
            stream
                .event(json!({"type":"item.started","item":{"type":"image_generation","id":item}}));
        }
        stream.event(json!({"type":"item.completed","item":{"type":"image_generation","id":"b","call_id":"call-b"}}));
        stream.event(json!({"type":"item.completed","item":{"type":"image_generation","id":"a","saved_path":folder.join("last.png")}}));
        stream.generated(base);
        assert_eq!(stream.previews.len(), 2);
        assert_eq!(
            stream.previews[0]["data"],
            STANDARD.encode(b"\x89PNG\r\n\x1a\nfirst")
        );
        assert_eq!(
            stream.previews[1]["data"],
            STANDARD.encode(b"\x89PNG\r\n\x1a\nsecond")
        );
    }
}
