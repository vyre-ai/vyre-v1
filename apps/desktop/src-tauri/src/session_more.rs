// Cowork, Grok and OpenCode: where each keeps a person's chats. Read only; OpenCode's database may be in use, so it is opened for reading only and never copied.
use crate::session_files::{contained_file, contained_files, for_each_line};
use crate::session_find::{claude_facts, clip_title, content_text, is_prompt, millis, Homes, SessionSource};
use rusqlite::{Connection, OpenFlags};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

const MAX_JSON: u64 = 2 * 1024 * 1024;

fn json_file(path: &Path) -> Option<Value> {
    if fs::metadata(path).ok()?.len() > MAX_JSON { return None; }
    serde_json::from_str(&fs::read_to_string(path).ok()?).ok()
}

fn text_of(v: &Value, pointer: &str) -> Option<String> {
    v.pointer(pointer).and_then(Value::as_str).filter(|s| !s.is_empty() && s.len() <= 4096).map(ToOwned::to_owned)
}

fn plain_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Cowork keeps a small card per chat (`local_<id>.json`) and the chat itself, in Claude Code's shape, in the folder of the same name.
pub fn cowork(homes: &Homes) -> Vec<SessionSource> {
    let Some(root) = homes.claude_desktop.as_ref() else { return Vec::new(); };
    let base = root.join("local-agent-mode-sessions");
    let folders = |dir: &Path| -> Vec<PathBuf> {
        fs::read_dir(dir).map(|e| e.flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_dir())).map(|e| e.path()).collect()).unwrap_or_default()
    };
    let mut out = Vec::new();
    for owner in folders(&base).iter().flat_map(|org| folders(org)) {
        let Ok(entries) = fs::read_dir(&owner) else { continue; };
        for card in entries.flatten().map(|e| e.path()) {
            let Some(name) = card.file_name().and_then(|n| n.to_str()) else { continue; };
            if !name.starts_with("local_") || !name.ends_with(".json") || !contained_file(root, &card) { continue; }
            let Some(v) = json_file(&card) else { continue; };
            if text_of(&v, "/parentSessionId").is_some() { continue; }
            let Some(id) = text_of(&v, "/cliSessionId").filter(|i| plain_id(i)) else { continue; };
            let wanted = format!("{id}.jsonl");
            let Some(chat) = contained_files(root, &card.with_extension("").join(".claude").join("projects")).into_iter()
                .find(|f| f.file_name().and_then(|n| n.to_str()) == Some(wanted.as_str())) else { continue; };
            let Some((first, _)) = claude_facts(&chat) else { continue; };
            let title = text_of(&v, "/title").and_then(|t| clip_title(&t)).unwrap_or(first);
            let updated = v.get("lastActivityAt").and_then(Value::as_i64).map(|n| n.to_string()).or_else(|| millis(&chat));
            out.push(SessionSource { title: Some(title), updated_at: updated, ..SessionSource::new("cowork", &id, &chat) });
        }
    }
    out
}

pub fn grok(homes: &Homes) -> Vec<SessionSource> {
    let Some(root) = homes.grok.as_ref() else { return Vec::new(); };
    let base = root.join("sessions");
    let mut out = Vec::new();
    for card in contained_files(root, &base) {
        if card.file_name().and_then(|n| n.to_str()) != Some("summary.json") || card.strip_prefix(&base).map_or(true, |r| r.components().count() != 3) { continue; }
        let Some(v) = json_file(&card) else { continue; };
        if text_of(&v, "/session_kind").is_some() { continue; }
        let Some(id) = text_of(&v, "/info/id").filter(|i| plain_id(i)) else { continue; };
        let chat = card.with_file_name("chat_history.jsonl");
        if !contained_file(root, &chat) { continue; }
        let mut first = None;
        let _ = for_each_line(&chat, 4 * 1024 * 1024, |line| {
            let Ok(m) = serde_json::from_str::<Value>(line) else { return true; };
            if m.get("type").and_then(Value::as_str) == Some("user") && m.get("synthetic_reason").is_none_or(Value::is_null) {
                let text = m.get("content").map(content_text).unwrap_or_default();
                if is_prompt(&text) { first = clip_title(&text); }
            }
            first.is_none()
        });
        let Some(first) = first else { continue; };
        let title = text_of(&v, "/session_summary").and_then(|t| clip_title(&t)).unwrap_or(first);
        out.push(SessionSource { title: Some(title), cwd: text_of(&v, "/info/cwd"), created_at: text_of(&v, "/created_at"), updated_at: millis(&chat), ..SessionSource::new("grok", &id, &chat) });
    }
    out
}

/// Read only, so a database OpenCode is writing to stays its own; the newest rows are still seen.
pub fn open_opencode(path: &Path) -> rusqlite::Result<Connection> {
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.busy_timeout(std::time::Duration::from_secs(3))?;
    Ok(db)
}

pub fn opencode(homes: &Homes) -> Vec<SessionSource> {
    let Some(root) = homes.opencode.as_ref() else { return Vec::new(); };
    let path = root.join("opencode.db");
    if !contained_file(root, &path) { return Vec::new(); }
    let list = || -> rusqlite::Result<Vec<SessionSource>> {
        let db = open_opencode(&path)?;
        let mut rows = db.prepare(
            "SELECT s.id, s.directory, s.title, CAST(s.time_created AS TEXT), CAST(s.time_updated AS TEXT),
               (SELECT m.data FROM session_message m WHERE m.session_id = s.id AND m.type = 'user' ORDER BY m.seq LIMIT 1)
             FROM session_v2 s WHERE s.parent_id IS NULL",
        )?;
        let mut out = Vec::new();
        let mut found = rows.query([])?;
        while let Some(row) = found.next()? {
            // one odd row is passed over, not the whole app
            let (Ok(id), Ok(Some(first))) = (row.get::<_, String>(0), row.get::<_, Option<String>>(5)) else { continue; };
            if !plain_id(&id) { continue; }
            let first = serde_json::from_str::<Value>(&first).ok().and_then(|v| text_of_any(&v));
            let title = row.get::<_, Option<String>>(2).ok().flatten().and_then(|t| clip_title(&t)).or_else(|| first.and_then(|t| clip_title(&t)));
            let Some(title) = title else { continue; };
            out.push(SessionSource {
                title: Some(title),
                cwd: row.get::<_, Option<String>>(1).ok().flatten().filter(|d| !d.is_empty()),
                created_at: row.get(3).ok(),
                updated_at: row.get(4).ok(),
                ..SessionSource::new("opencode", &id, &path)
            });
        }
        Ok(out)
    };
    list().unwrap_or_default()
}

fn text_of_any(v: &Value) -> Option<String> {
    v.get("text").and_then(Value::as_str).filter(|t| !t.is_empty()).map(ToOwned::to_owned)
}
