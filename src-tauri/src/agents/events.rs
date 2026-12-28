use super::context::{attachment_path, display};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::{env, fs};

pub(super) struct Stream<'a> {
    id: &'a str,
    root: &'a Path,
    read_only: bool,
    emit: &'a dyn Fn(Value),
    thread: String,
    text: String,
    media: Vec<String>,
    usage: Value,
    delta: HashSet<u64>,
    tools: HashMap<String, (String, Option<String>)>,
    final_error: Option<String>,
    warning: Option<String>,
    done: bool,
}

fn field<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or_default()
}
pub(super) fn small(text: &str) -> String {
    let lower = text.to_ascii_lowercase().replace(['"', '\''], "");
    if [
        "authorization:",
        "bearer ",
        "api_key",
        "api-key",
        "apikey",
        "access_token",
        "auth_token",
        "password=",
        "secret=",
        "sk-proj-",
        "sk-ant-",
        "ghp_",
        "github_pat_",
        "xoxb-",
        "refresh_token",
        "id_token",
        "authorization=",
        "token=",
        "token:",
        "password:",
        "secret:",
        "cookie:",
        "private key-----",
    ]
    .iter()
    .any(|token| lower.contains(token))
        || lower
            .split(|c: char| !c.is_ascii_alphanumeric() && !matches!(c, '-' | '_'))
            .any(|part| part.starts_with("sk-") && part.len() > 12)
    {
        return "Potential credential hidden".to_string();
    }
    text.chars().take(500).collect()
}

impl<'a> Stream<'a> {
    pub fn new(id: &'a str, root: &'a Path, read_only: bool, emit: &'a dyn Fn(Value)) -> Self {
        Self {
            id,
            root,
            read_only,
            emit,
            thread: String::new(),
            text: String::new(),
            media: vec![],
            usage: Value::Null,
            delta: HashSet::new(),
            tools: HashMap::new(),
            final_error: None,
            warning: None,
            done: false,
        }
    }
    fn activity(&self, kind: &str, text: &str, status: &str) {
        (self.emit)(json!({"type":kind,"id":self.id,"text":small(text),"status":status}));
    }
    fn append(&mut self, text: &str, paragraph: bool) {
        if text.is_empty() {
            return;
        }
        let mut fragment = String::new();
        if paragraph && !self.text.is_empty() && !self.text.ends_with('\n') {
            fragment.push_str("\n\n")
        }
        fragment.push_str(text);
        self.text.push_str(&fragment);
        (self.emit)(json!({"type":"text","id":self.id,"text":fragment}));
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
        let done = phase == "item.completed";
        let status = match field(item, "status") {
            "" if done => "completed",
            "" => "running",
            s => s,
        };
        match kind {
            "agent_message" if !done => {}
            "reasoning" => {}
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
                    self.activity("tool", &format!("{} {path}", field(change, "kind")), status);
                    if done {
                        self.link(path)
                    }
                }
            }
            "mcp_tool_call" => self.activity(
                "tool",
                &format!("{} / {}", field(item, "server"), field(item, "tool")),
                status,
            ),
            "command_execution" => self.activity("tool", field(item, "command"), status),
            "image_generation" | "image_generation_call" => {
                self.activity("tool", "Generate image", status);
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
        for (i, item) in v["message"]["content"]
            .as_array()
            .into_iter()
            .flatten()
            .enumerate()
        {
            match field(item, "type") {
                "text" if sub => self.activity("subagent", field(item, "text"), "message"),
                "text" if !self.delta.contains(&(i as u64)) => {
                    self.append(field(item, "text"), true)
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
                    let detail = ["file_path", "description", "command", "pattern"]
                        .iter()
                        .find_map(|k| item["input"][k].as_str())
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
                    let (name, path) = self
                        .tools
                        .remove(id)
                        .unwrap_or_else(|| (id.to_string(), None));
                    let failed = item["is_error"] == true;
                    self.activity(
                        if matches!(name.as_str(), "Agent" | "Task") {
                            "subagent"
                        } else {
                            kind
                        },
                        &name,
                        if failed { "failed" } else { "completed" },
                    );
                    if let Some(path) = path.filter(|_| !failed) {
                        self.link(&path)
                    }
                }
                _ => {}
            }
        }
    }
    pub fn event(&mut self, v: Value) {
        let phase = field(&v, "type");
        match phase {
            "thread.started" => self.thread = field(&v, "thread_id").to_string(),
            "item.started" | "item.updated" | "item.completed" => {
                self.codex_item(&v["item"], phase)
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
                    self.delta.clear()
                }
                if field(&e["delta"], "type") == "text_delta" {
                    let i = e["index"].as_u64().unwrap_or(0);
                    let first = self.delta.insert(i);
                    self.append(field(&e["delta"], "text"), first)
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
                self.complete(&v["usage"])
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
    fn generated(&mut self, base: &Path) {
        if self.read_only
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
        for src in files.flatten() {
            if !src.file_type().is_ok_and(|t| t.is_file()) || !is_media(&src.path()) {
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
            let path = dst.join(src.file_name());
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
            if let Some(home) = env::var_os("CODEX_HOME")
                .map(PathBuf::from)
                .or_else(|| env::home_dir().map(|p| p.join(".codex")))
            {
                self.generated(&home.join("generated_images"))
            }
        }
        json!({"id":self.id,"text":text,"usage":self.usage,"media":self.media,"cancelled":cancelled})
    }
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
            | "gltf"
            | "obj"
            | "stl"
    )
}

#[cfg(test)]
mod tests {
    use super::*;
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
        let mut read = Stream::new("test", &root, true, &|_| {});
        read.thread = id.into();
        read.generated(&base);
        assert!(read.media.is_empty());
    }
}
