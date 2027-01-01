// Reads one chosen chat for the page. Words and tool calls come in; long outputs, pictures and hidden reasoning are left out, so a very large chat fits. Helpers' chats are not brought.
// Grok, OpenCode, Pi and Hermes (session_new.rs) are rewritten into Claude Code's line shape here, so the page has one reader (client/src/session-import/parse.ts).
use crate::session_files::{contained_file, for_each_part, Passed};
use crate::session_find::{offered, Homes, SessionSource};
use crate::session_more::open_opencode;
use crate::session_repo::local_repo_metadata;
use serde_json::{json, Map, Value};
use std::collections::VecDeque;
use std::path::PathBuf;

/// The most one chat may send to the page. When a chat has more, its newest part is kept and the page says which dates were left out. It is far above any real chat.
const MAX_KEPT: usize = 128 * 1024 * 1024;
/// The parts of a tool call the page writes its one line from (describeTool in parse.ts).
const TOOL_INPUT: [&str; 11] = ["file_path", "notebook_path", "path", "command", "cmd", "pattern", "query", "glob", "url", "description", "prompt"];
pub(crate) const MAX_WORDS: usize = 100_000;
const MAX_OUTPUT: usize = 4_000;
const DROPPED_KEYS: [&str; 4] = ["toolUseResult", "base_instructions", "encrypted_content", "signature"];

/// What of a chat did not come in, and between which dates, for the page to say.
#[derive(Default)]
pub(crate) struct LeftOut {
    count: u64,
    from: Option<String>,
    to: Option<String>,
}

impl LeftOut {
    fn say(&self, reason: &str) -> Option<Value> {
        if self.count == 0 { return None; }
        let mut out = json!({ "reason": reason });
        // no count: what is counted here are lines of the file, and a tool call or its output is a line but no message
        if let Some(from) = &self.from { out["from"] = json!(from); }
        if let Some(to) = &self.to { out["to"] = json!(to); }
        Some(out)
    }
}

/// The newest lines that fit in `most` bytes, and what of the file is not among them.
pub(crate) struct Kept {
    lines: VecDeque<(String, Option<String>)>,
    bytes: usize,
    most: usize,
    oldest: LeftOut,
    long: LeftOut,
    rest: LeftOut,
    /// The date of the last line read.
    last: Option<String>,
    /// A long line was passed over and no date has been read since.
    open: bool,
}

impl Default for Kept {
    fn default() -> Self { Kept::within(MAX_KEPT) }
}

impl Kept {
    pub(crate) fn within(most: usize) -> Self {
        Kept { lines: VecDeque::new(), bytes: 0, most, oldest: LeftOut::default(), long: LeftOut::default(), rest: LeftOut::default(), last: None, open: false }
    }
    /// The date a line of the file carries, whether or not the page shows anything of it.
    pub(crate) fn dated(&mut self, value: &Value) {
        let Some(at) = value.get("timestamp").and_then(Value::as_str) else { return; };
        if self.open { self.long.to = Some(at.to_string()); self.open = false; }
        self.last = Some(at.to_string());
    }
    pub(crate) fn passed(&mut self, what: Passed) {
        match what {
            Passed::LongLine => {
                if self.long.count == 0 { self.long.from = self.last.clone(); }
                self.long.count += 1;
                self.long.to = None;
                self.open = true;
            }
            Passed::Rest => { self.rest = LeftOut { count: 1, from: self.last.clone(), to: None }; }
        }
    }
    pub(crate) fn push(&mut self, value: &Value) {
        let at = value.get("timestamp").and_then(Value::as_str).map(str::to_string);
        let line = value.to_string();
        self.bytes += line.len() + 1;
        self.lines.push_back((line, at));
        while self.bytes > self.most {
            let Some((old, at)) = self.lines.pop_front() else { break; };
            self.bytes -= old.len() + 1;
            self.oldest.count += 1;
            if self.oldest.from.is_none() { self.oldest.from = at.clone(); }
            if at.is_some() { self.oldest.to = at; }
        }
    }
    /// The kept text, and what was left out of it.
    pub(crate) fn done(self) -> (String, Vec<Value>) {
        let left = [self.oldest.say("oldest"), self.long.say("long_line"), self.rest.say("packed_limit")].into_iter().flatten().collect();
        (self.lines.into_iter().map(|(mut l, _)| { l.push('\n'); l }).collect(), left)
    }
}

fn cut_at(text: &mut String, max: usize) {
    if text.len() > max {
        let mut end = max;
        while !text.is_char_boundary(end) { end -= 1; }
        text.truncate(end);
    }
}

/// Shortens every long string in a line; what a tool gave back or was given is shortened more than what was said.
pub(crate) fn shrink(value: &mut Value, max: usize) {
    match value {
        Value::String(text) => cut_at(text, max),
        Value::Array(items) => items.iter_mut().for_each(|item| shrink(item, max)),
        Value::Object(map) => shrink_map(map, max),
        _ => {}
    }
}

fn shrink_map(map: &mut Map<String, Value>, max: usize) {
    for key in DROPPED_KEYS { map.remove(key); }
    let kind = map.get("type").and_then(Value::as_str).unwrap_or("").to_string();
    let max = if kind == "tool_result" || kind == "tool_use" || kind.ends_with("_output") || kind.ends_with("_call") { max.min(MAX_OUTPUT) } else { max };
    // a picture is not words
    if kind == "image" || kind == "input_image" { map.retain(|key, _| key == "type"); }
    for (_, item) in map.iter_mut() { shrink(item, max); }
}

/// Only what the page reads of one line, or nothing when it shows none of it. A real line is mostly bookkeeping around the words.
fn slim(provider: &str, mut line: Value) -> Option<Value> {
    if provider == "codex" {
        if line.pointer("/payload/type").and_then(Value::as_str) == Some("reasoning") { return None; }
        return Some(line);
    }
    let mut content = line.pointer_mut("/message/content")?.take();
    if let Value::Array(blocks) = &mut content {
        blocks.retain(|b| matches!(b.get("type").and_then(Value::as_str), Some("text" | "tool_use" | "tool_result")));
        if blocks.is_empty() { return None; }
        for block in blocks.iter_mut() {
            if let Some(Value::Object(input)) = block.get_mut("input") { input.retain(|key, _| TOOL_INPUT.contains(&key.as_str())); }
        }
    }
    let mut out = json!({ "type": line["type"], "message": { "role": line["message"]["role"], "content": content } });
    for key in ["uuid", "timestamp"] {
        if let Some(v) = line.get(key) { out[key] = v.clone(); }
    }
    Some(out)
}

/// The lines of a Claude Code or Codex transcript the page reads; bookkeeping, injected text and helpers' lines are dropped.
fn jsonl(source: &SessionSource, file: &std::path::Path) -> Result<(String, Vec<Value>), String> {
    let mut kept = Kept::default();
    for_each_part(file, u64::MAX, |part| {
        let line = match part { Ok(line) => line, Err(what) => { kept.passed(what); return true; } };
        let Ok(mut value) = serde_json::from_str::<Value>(line) else { return true; };
        kept.dated(&value);
        let kind = value.get("type").and_then(Value::as_str).unwrap_or("");
        let wanted = if source.provider == "codex" { kind == "response_item" || kind == "session_meta" } else { kind == "user" || kind == "assistant" };
        let injected = ["isMeta", "isSidechain", "isCompactSummary"].iter().any(|k| value.get(*k).and_then(Value::as_bool) == Some(true));
        if wanted && !injected {
            shrink(&mut value, MAX_WORDS);
            if let Some(value) = slim(&source.provider, value) { kept.push(&value); }
        }
        true
    })?;
    Ok(kept.done())
}

pub(crate) fn turn(role: &str, id: String, at: &Option<String>, content: Value) -> Value {
    let mut line = json!({ "type": role, "uuid": id, "message": { "role": role, "content": content } });
    if let Some(at) = at { line["timestamp"] = json!(at); }
    line
}

fn grok(source: &SessionSource, file: &std::path::Path) -> Result<(String, Vec<Value>), String> {
    let mut kept = Kept::default();
    let mut n = 0_u64;
    for_each_part(file, u64::MAX, |part| {
        n += 1;
        let line = match part { Ok(line) => line, Err(what) => { kept.passed(what); return true; } };
        let Ok(m) = serde_json::from_str::<Value>(line) else { return true; };
        let role = m.get("type").and_then(Value::as_str).unwrap_or("");
        if (role != "user" && role != "assistant") || m.get("synthetic_reason").is_some_and(|r| !r.is_null()) { return true; }
        let text = match m.get("content") {
            Some(Value::String(text)) => text.clone(),
            Some(Value::Array(parts)) => parts.iter().filter_map(|p| p.get("text").and_then(Value::as_str)).collect::<Vec<_>>().join("\n"),
            _ => String::new(),
        };
        if !text.is_empty() {
            let mut value = turn(role, format!("grok:{n}"), &source.created_at, json!([{ "type": "text", "text": text }]));
            shrink(&mut value, MAX_WORDS);
            kept.push(&value);
        }
        true
    })?;
    Ok(kept.done())
}

/// Milliseconds since 1970 as the page's date text (UTC).
pub(crate) fn iso(ms: i64) -> String {
    let (secs, ms) = (ms.div_euclid(1000), ms.rem_euclid(1000));
    let (days, rest) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // the civil date of a day count (Howard Hinnant's method)
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{ms:03}Z", rest / 3600, rest / 60 % 60, rest % 60)
}

fn opencode(source: &SessionSource, file: &std::path::Path) -> Result<(String, Vec<Value>), String> {
    let read = || -> rusqlite::Result<(String, Vec<Value>)> {
        let db = open_opencode(file)?;
        let mut rows = db.prepare("SELECT id, type, time_created, data FROM session_message WHERE session_id = ?1 AND type IN ('user','assistant') ORDER BY seq")?;
        let mut found = rows.query([&source.session_id])?;
        let mut kept = Kept::default();
        while let Some(row) = found.next()? {
            let (Ok(id), Ok(role), Ok(at), Ok(data)) = (row.get::<_, String>(0), row.get::<_, String>(1), row.get::<_, i64>(2), row.get::<_, String>(3)) else { continue; };
            let Ok(data) = serde_json::from_str::<Value>(&data) else { continue; };
            let at = Some(iso(at));
            let (mut content, mut results) = (Vec::new(), Vec::new());
            if role == "user" {
                if let Some(text) = data.get("text").and_then(Value::as_str) { content.push(json!({ "type": "text", "text": text })); }
            }
            for part in data.get("content").and_then(Value::as_array).into_iter().flatten() {
                match part.get("type").and_then(Value::as_str) {
                    Some("text") => content.push(json!({ "type": "text", "text": part.get("text") })),
                    Some("tool") => {
                        let call = part.get("id").and_then(Value::as_str).unwrap_or("");
                        content.push(json!({ "type": "tool_use", "id": call, "name": part.get("name"), "input": part.pointer("/state/input") }));
                        results.push(json!({ "type": "tool_result", "tool_use_id": call, "content": part.pointer("/state/content"), "is_error": part.pointer("/state/status").and_then(Value::as_str) == Some("error") }));
                    }
                    _ => {}
                }
            }
            for (role, id, content) in [(role.as_str(), id.clone(), content), ("user", format!("{id}:results"), results)] {
                if content.is_empty() { continue; }
                let mut value = turn(role, id, &at, Value::Array(content));
                shrink(&mut value, MAX_WORDS);
                kept.push(&value);
            }
        }
        Ok(kept.done())
    };
    read().map_err(|_| "This chat could not be read from OpenCode.".to_string())
}

pub fn read(source: &SessionSource, homes: &Homes) -> Result<Value, String> {
    let file = PathBuf::from(&source.transcript_path).canonicalize().map_err(|_| "The transcript is unavailable.")?;
    let root = homes.root(&source.provider, &file).ok_or("The transcript is outside its provider folder.")?;
    if !contained_file(root, &file) { return Err("The transcript is outside its provider folder.".into()); }
    let (text, left_out) = match source.provider.as_str() {
        "grok" => grok(source, &file)?,
        "opencode" => opencode(source, &file)?,
        "pi" => crate::session_new::read_pi(&file)?,
        "hermes" => crate::session_new::read_hermes(source, &file)?,
        _ => jsonl(source, &file)?,
    };
    let mut selected = source.clone();
    if let Some((repo_root, remote)) = selected.cwd.as_deref().and_then(local_repo_metadata) {
        selected.cwd = Some(repo_root);
        selected.git_origin_url = remote.or(selected.git_origin_url);
    }
    selected.repository_metadata_authoritative = true;
    let mut got = json!({ "source": selected, "documents": [{ "namespace": "main", "text": text }] });
    if !left_out.is_empty() { got["leftOut"] = Value::Array(left_out); }
    Ok(got)
}

/// Only a key the search offered crosses this boundary, never a page-supplied path.
#[tauri::command]
pub async fn read_session_source(session_key: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let source = offered(&session_key).ok_or("Choose a discovered local session first.")?;
        read(&source, &Homes::of_user())
    })
    .await
    .map_err(|_| "The selected session could not be read.".to_string())?
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_stored_time_becomes_the_date_the_page_reads() {
        assert_eq!(super::iso(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(super::iso(1_760_000_000_500), "2025-10-09T08:53:20.500Z");
    }

    #[test]
    fn a_long_chat_comes_in_from_its_first_message() {
        let dir = std::env::temp_dir().join(format!("vyre-long-chat-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("long.jsonl");
        let said = "x".repeat(4_000);
        let lines: String = (0..3_000).map(|n| format!("{{\"type\":\"user\",\"uuid\":\"m{n}\",\"message\":{{\"role\":\"user\",\"content\":\"{said}\"}}}}\n")).collect();
        std::fs::write(&file, lines).unwrap();
        let source = crate::session_find::SessionSource::new("claude", "s", &file);
        let (text, left) = super::jsonl(&source, &file).unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(text.lines().count(), 3_000);
        assert!(left.is_empty());
    }

    #[test]
    fn only_what_the_page_shows_is_kept_of_a_line() {
        let line = serde_json::json!({"type":"assistant","uuid":"a","timestamp":"2026-01-01T00:00:00Z","cwd":"/x","usage":{"n":1},"message":{"role":"assistant","model":"m","content":[{"type":"thinking","thinking":"hm"},{"type":"tool_use","id":"t","name":"Write","input":{"file_path":"/x/a.ts","content":"long"}}]}});
        assert_eq!(super::slim("claude", line).unwrap(), serde_json::json!({"type":"assistant","uuid":"a","timestamp":"2026-01-01T00:00:00Z","message":{"role":"assistant","content":[{"type":"tool_use","id":"t","name":"Write","input":{"file_path":"/x/a.ts"}}]}}));
        assert!(super::slim("claude", serde_json::json!({"type":"assistant","message":{"role":"assistant","content":[{"type":"thinking","thinking":"hm"}]}})).is_none());
    }
}
