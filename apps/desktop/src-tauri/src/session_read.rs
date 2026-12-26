// Reads one chosen chat for the page. Words and tool calls come in; long outputs, pictures and hidden reasoning are left out, so a very large chat fits. Helpers' chats are not brought.
// Grok and OpenCode are rewritten into Claude Code's line shape here, so the page has one reader (client/src/session-import/parse.ts).
use crate::session_files::{contained_file, for_each_line};
use crate::session_find::{offered, Homes, SessionSource};
use crate::session_more::open_opencode;
use crate::session_repo::local_repo_metadata;
use serde_json::{json, Map, Value};
use std::collections::VecDeque;
use std::path::PathBuf;

/// The most one chat may send to the page. When a chat has more, its newest part is kept.
const MAX_KEPT: usize = 7 * 1024 * 1024;
const MAX_WORDS: usize = 100_000;
const MAX_OUTPUT: usize = 4_000;
const DROPPED_KEYS: [&str; 4] = ["toolUseResult", "base_instructions", "encrypted_content", "signature"];

/// The newest lines that fit.
#[derive(Default)]
struct Kept {
    lines: VecDeque<String>,
    bytes: usize,
}

impl Kept {
    fn push(&mut self, value: &Value) {
        let line = value.to_string();
        self.bytes += line.len() + 1;
        self.lines.push_back(line);
        while self.bytes > MAX_KEPT {
            let Some(old) = self.lines.pop_front() else { break; };
            self.bytes -= old.len() + 1;
        }
    }
    fn text(self) -> String {
        self.lines.into_iter().map(|mut l| { l.push('\n'); l }).collect()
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
fn shrink(value: &mut Value, max: usize) {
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

/// The lines of a Claude Code or Codex transcript the page reads; bookkeeping, injected text and helpers' lines are dropped.
fn jsonl(source: &SessionSource, file: &std::path::Path) -> Result<String, String> {
    let mut kept = Kept::default();
    for_each_line(file, u64::MAX, |line| {
        let Ok(mut value) = serde_json::from_str::<Value>(line) else { return true; };
        let kind = value.get("type").and_then(Value::as_str).unwrap_or("");
        let wanted = if source.provider == "codex" { kind == "response_item" || kind == "session_meta" } else { kind == "user" || kind == "assistant" };
        let injected = ["isMeta", "isSidechain", "isCompactSummary"].iter().any(|k| value.get(*k).and_then(Value::as_bool) == Some(true));
        if wanted && !injected {
            shrink(&mut value, MAX_WORDS);
            kept.push(&value);
        }
        true
    })?;
    Ok(kept.text())
}

fn turn(role: &str, id: String, at: &Option<String>, content: Value) -> Value {
    let mut line = json!({ "type": role, "uuid": id, "message": { "role": role, "content": content } });
    if let Some(at) = at { line["timestamp"] = json!(at); }
    line
}

fn grok(source: &SessionSource, file: &std::path::Path) -> Result<String, String> {
    let mut kept = Kept::default();
    let mut n = 0_u64;
    for_each_line(file, u64::MAX, |line| {
        n += 1;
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
    Ok(kept.text())
}

/// Milliseconds since 1970 as the page's date text (UTC).
fn iso(ms: i64) -> String {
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

fn opencode(source: &SessionSource, file: &std::path::Path) -> Result<String, String> {
    let read = || -> rusqlite::Result<String> {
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
        Ok(kept.text())
    };
    read().map_err(|_| "This chat could not be read from OpenCode.".to_string())
}

pub fn read(source: &SessionSource, homes: &Homes) -> Result<Value, String> {
    let file = PathBuf::from(&source.transcript_path).canonicalize().map_err(|_| "The transcript is unavailable.")?;
    let root = homes.root(&source.provider, &file).ok_or("The transcript is outside its provider folder.")?;
    if !contained_file(root, &file) { return Err("The transcript is outside its provider folder.".into()); }
    let text = match source.provider.as_str() {
        "grok" => grok(source, &file)?,
        "opencode" => opencode(source, &file)?,
        _ => jsonl(source, &file)?,
    };
    let mut selected = source.clone();
    if let Some((repo_root, remote)) = selected.cwd.as_deref().and_then(local_repo_metadata) {
        selected.cwd = Some(repo_root);
        selected.git_origin_url = remote.or(selected.git_origin_url);
    }
    selected.repository_metadata_authoritative = true;
    Ok(json!({ "source": selected, "documents": [{ "namespace": "main", "text": text }] }))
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
}
