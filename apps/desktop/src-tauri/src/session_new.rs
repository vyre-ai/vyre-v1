// Pi and Hermes: where each keeps a person's chats, and how one is read. Read only. Both are rewritten into Claude Code's line shape, so the page has one reader.
// Pi keeps one file per chat, where a retried question starts a branch in the same file. Hermes keeps a database per profile, where a long chat goes on under a new id.
use crate::session_files::{contained_file, contained_files, for_each_line, for_each_part};
use crate::session_find::{clip_title, content_text, is_prompt, millis, Homes, SessionSource};
use crate::session_more::open_opencode;
use crate::session_read::{iso, shrink, turn, Kept, MAX_WORDS};
use rusqlite::Connection;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

const HEAD_BYTES: u64 = 4 * 1024 * 1024;

fn str_of<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(Value::as_str).unwrap_or("")
}

fn plain_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// The lines of one side of a turn, then what its tool calls gave back.
fn push(kept: &mut Kept, role: &str, id: String, at: &Option<String>, content: Vec<Value>) {
    if content.is_empty() { return; }
    let mut value = turn(role, id, at, Value::Array(content));
    shrink(&mut value, MAX_WORDS);
    kept.push(&value);
}

fn pi_one(file: &Path) -> Option<SessionSource> {
    let (mut id, mut cwd, mut started, mut first, mut name) = (None, None, None, None, None);
    for_each_line(file, HEAD_BYTES, |line| {
        let Ok(v) = serde_json::from_str::<Value>(line) else { return true; };
        match str_of(&v, "type") {
            "session" => {
                id = Some(str_of(&v, "id").to_string());
                cwd = Some(str_of(&v, "cwd").to_string()).filter(|c| !c.is_empty() && c.len() <= 4096);
                started = Some(str_of(&v, "timestamp").to_string()).filter(|t| !t.is_empty());
            }
            "session_info" => name = clip_title(str_of(&v, "name")),
            "message" if first.is_none() && v.pointer("/message/role").and_then(Value::as_str) == Some("user") => {
                first = v.pointer("/message/content").map(content_text).filter(|t| is_prompt(t)).and_then(|t| clip_title(&t));
            }
            _ => {}
        }
        true
    })
    .ok()?;
    let id = id.filter(|i| plain_id(i))?;
    let first = first?;
    Some(SessionSource { title: name.or_else(|| Some(first.clone())), first: Some(first), cwd, created_at: started, updated_at: millis(file), ..SessionSource::new("pi", &id, file) })
}

pub fn pi(homes: &Homes) -> Vec<SessionSource> {
    let Some(root) = homes.pi.as_ref() else { return Vec::new(); };
    contained_files(root, &root.join("sessions")).iter()
        .filter(|f| f.extension().is_some_and(|e| e == "jsonl"))
        .filter_map(|f| pi_one(f))
        .collect()
}

/// The entries from the last one written back to the start: the branch the person was on. The others were given up.
fn pi_branch(file: &Path) -> Result<HashSet<String>, String> {
    let mut parents: HashMap<String, String> = HashMap::new();
    let mut last = String::new();
    for_each_part(file, u64::MAX, |part| {
        let Ok(line) = part else { return true; };
        let Ok(v) = serde_json::from_str::<Value>(line) else { return true; };
        let id = str_of(&v, "id");
        if str_of(&v, "type") != "session" && !id.is_empty() {
            parents.insert(id.to_string(), str_of(&v, "parentId").to_string());
            last = id.to_string();
        }
        true
    })?;
    let mut on = HashSet::new();
    while !last.is_empty() && on.insert(last.clone()) {
        last = parents.get(&last).cloned().unwrap_or_default();
    }
    Ok(on)
}

pub fn read_pi(file: &Path) -> Result<(String, Vec<Value>), String> {
    let on = pi_branch(file)?;
    let mut kept = Kept::default();
    for_each_part(file, u64::MAX, |part| {
        let line = match part { Ok(line) => line, Err(what) => { kept.passed(what); return true; } };
        let Ok(v) = serde_json::from_str::<Value>(line) else { return true; };
        kept.dated(&v);
        let id = str_of(&v, "id");
        if str_of(&v, "type") != "message" || !on.contains(id) { return true; }
        let Some(m) = v.get("message") else { return true; };
        let at = Some(str_of(&v, "timestamp").to_string()).filter(|t| !t.is_empty());
        let text = |t: &str| json!({ "type": "text", "text": t });
        let parts = match m.get("content") {
            Some(Value::String(said)) => vec![text(said)],
            Some(Value::Array(blocks)) => blocks.iter().filter_map(|b| match str_of(b, "type") {
                "text" => Some(text(str_of(b, "text"))),
                "toolCall" => Some(json!({ "type": "tool_use", "id": b.get("id"), "name": b.get("name"), "input": b.get("arguments") })),
                _ => None,
            }).collect(),
            _ => Vec::new(),
        };
        match str_of(m, "role") {
            role @ ("user" | "assistant") => push(&mut kept, role, id.to_string(), &at, parts),
            "toolResult" => push(&mut kept, "user", id.to_string(), &at, vec![json!({ "type": "tool_result", "tool_use_id": m.get("toolCallId"), "content": parts, "is_error": m.get("isError") })]),
            _ => {}
        }
        true
    })?;
    Ok(kept.done())
}

/// Every database of Hermes on this computer: its own, and one per profile.
fn hermes_stores(root: &Path) -> Vec<PathBuf> {
    let mut stores = vec![root.join("state.db")];
    if let Ok(entries) = fs::read_dir(root.join("profiles")) {
        stores.extend(entries.flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_dir())).map(|e| e.path().join("state.db")));
    }
    stores.retain(|db| contained_file(root, db));
    stores.sort();
    stores
}

/// An older Hermes has not added every column yet, so each one is asked for first.
fn has(db: &Connection, table: &str, column: &str) -> bool {
    db.query_row("SELECT 1 FROM pragma_table_info(?1) WHERE name = ?2", [table, column], |_| Ok(())).is_ok()
}

fn column(db: &Connection, table: &str, name: &str, otherwise: &str) -> String {
    if has(db, table, name) { format!("s.{name}") } else { otherwise.to_string() }
}

/// A stored answer is plain text, or (a picture with words) a mark and then a list of parts.
fn hermes_text(stored: &str) -> String {
    match stored.strip_prefix("\u{0}json:") {
        Some(packed) => serde_json::from_str::<Value>(packed).map(|v| content_text(&v)).unwrap_or_default(),
        None => stored.to_string(),
    }
}

struct Card {
    id: String,
    parent: Option<String>,
    source: String,
    marks: Value,
    ended: String,
    title: Option<String>,
    cwd: Option<String>,
    branch: Option<String>,
    started: f64,
}

/// What a child chat is to its parent: the same chat going on after it was shortened, a chat of its own, or a helper's work.
fn continues(child: &Card, parent: &Card) -> bool {
    parent.ended == "compression" && child.source != "tool" && child.marks.get("_branched_from").is_none() && child.marks.get("_delegate_from").is_none()
}

fn own_chat(card: &Card, parent: Option<&Card>) -> bool {
    // "tool" and "cron" chats were started by a program, not typed by the person
    if card.source == "tool" || card.source == "cron" || card.marks.get("_delegate_from").is_some() { return false; }
    let Some(parent) = parent else { return card.parent.is_none(); };
    !continues(card, parent) && (card.marks.get("_branched_from").is_some() || card.marks.get("_reset_from").is_some() || parent.ended == "branched")
}

fn hermes_cards(db: &Connection) -> rusqlite::Result<Vec<Card>> {
    let col = |name: &str| column(db, "sessions", name, "NULL");
    let sql = format!(
        "SELECT s.id, {}, s.source, {}, {}, {}, {}, {}, s.started_at FROM sessions s ORDER BY s.started_at",
        col("parent_session_id"), col("model_config"), col("end_reason"), col("title"), col("cwd"), col("git_branch")
    );
    let mut rows = db.prepare(&sql)?;
    let mut found = rows.query([])?;
    let mut out = Vec::new();
    while let Some(row) = found.next()? {
        let text = |n: usize| row.get::<_, Option<String>>(n).ok().flatten().filter(|t| !t.is_empty());
        let Some(id) = text(0) else { continue; };
        out.push(Card {
            id,
            parent: text(1),
            source: text(2).unwrap_or_default(),
            marks: text(3).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null),
            ended: text(4).unwrap_or_default(),
            title: text(5),
            cwd: text(6).filter(|c| c.len() <= 4096),
            branch: text(7),
            started: row.get::<_, f64>(8).unwrap_or(0.0),
        });
    }
    Ok(out)
}

/// The chat and every id it went on under, oldest first.
fn chain<'a>(cards: &'a [Card], start: &'a Card) -> Vec<&'a Card> {
    let mut out = vec![start];
    while out.len() < cards.len() {
        let last = out[out.len() - 1];
        let Some(next) = cards.iter().rev().find(|c| c.parent.as_deref() == Some(last.id.as_str()) && continues(c, last)) else { break; };
        out.push(next);
    }
    out
}

/// What was shown of one chat. Rows that were taken back are left out; rows only shortened away from the model's memory stay.
fn hermes_rows(db: &Connection) -> String {
    let shown = match (has(db, "messages", "active"), has(db, "messages", "compacted")) {
        (true, true) => " AND (active = 1 OR compacted = 1)",
        (true, false) => " AND active = 1",
        _ => "",
    };
    let summary = if has(db, "messages", "_compressed_summary") { " AND _compressed_summary = 0" } else { "" };
    format!("FROM messages WHERE session_id = ?1{shown}{summary}")
}

pub fn hermes(homes: &Homes) -> Vec<SessionSource> {
    let Some(root) = homes.hermes.as_ref() else { return Vec::new(); };
    let list = |path: &Path| -> rusqlite::Result<Vec<SessionSource>> {
        let db = open_opencode(path)?;
        let cards = hermes_cards(&db)?;
        let by_id: HashMap<&str, &Card> = cards.iter().map(|c| (c.id.as_str(), c)).collect();
        let rows = hermes_rows(&db);
        let mut first_of = db.prepare(&format!("SELECT content {rows} AND role = 'user' AND content IS NOT NULL ORDER BY id LIMIT 20"))?;
        let mut last_of = db.prepare(&format!("SELECT MAX(timestamp) {rows}"))?;
        let mut out = Vec::new();
        for card in cards.iter().filter(|c| own_chat(c, c.parent.as_deref().and_then(|p| by_id.get(p).copied()))) {
            if !plain_id(&card.id) { continue; }
            let parts = chain(&cards, card);
            let mut first = None;
            let mut last = card.started;
            for part in &parts {
                if first.is_none() {
                    let said = first_of.query_map([&part.id], |r| r.get::<_, String>(0))?.flatten().map(|t| hermes_text(&t)).find(|t| is_prompt(t));
                    first = said.and_then(|t| clip_title(&t));
                }
                last = last.max(last_of.query_row([&part.id], |r| r.get::<_, Option<f64>>(0))?.unwrap_or(0.0));
            }
            let Some(first) = first else { continue; };
            let title = parts.iter().rev().find_map(|p| p.title.as_deref().and_then(clip_title)).unwrap_or_else(|| first.clone());
            out.push(SessionSource {
                title: Some(title),
                first: Some(first),
                cwd: card.cwd.clone(),
                git_branch: card.branch.clone(),
                created_at: Some(((card.started * 1000.0) as i64).to_string()),
                updated_at: Some(((last * 1000.0) as i64).to_string()),
                ..SessionSource::new("hermes", &card.id, path)
            });
        }
        Ok(out)
    };
    hermes_stores(root).iter().flat_map(|path| list(path).unwrap_or_default()).collect()
}

pub fn read_hermes(source: &SessionSource, file: &Path) -> Result<(String, Vec<Value>), String> {
    let read = || -> rusqlite::Result<(String, Vec<Value>)> {
        let db = open_opencode(file)?;
        let cards = hermes_cards(&db)?;
        let start = cards.iter().find(|c| c.id == source.session_id).ok_or(rusqlite::Error::QueryReturnedNoRows)?;
        let calls = if has(&db, "messages", "tool_calls") { "tool_calls, tool_call_id" } else { "NULL, NULL" };
        let mut rows = db.prepare(&format!("SELECT id, role, content, timestamp, {calls} {} ORDER BY id", hermes_rows(&db)))?;
        let mut kept = Kept::default();
        for part in chain(&cards, start) {
            let mut found = rows.query([&part.id])?;
            while let Some(row) = found.next()? {
                let (Ok(n), Ok(role)) = (row.get::<_, i64>(0), row.get::<_, String>(1)) else { continue; };
                let text = row.get::<_, Option<String>>(2).ok().flatten().map(|t| hermes_text(&t)).unwrap_or_default();
                let at = row.get::<_, f64>(3).ok().map(|s| iso((s * 1000.0) as i64));
                let id = format!("hermes:{n}");
                let said = (!text.is_empty()).then(|| json!({ "type": "text", "text": text }));
                match role.as_str() {
                    "user" => push(&mut kept, "user", id, &at, said.into_iter().collect()),
                    "assistant" => {
                        let mut content: Vec<Value> = said.into_iter().collect();
                        let list = row.get::<_, Option<String>>(4).ok().flatten().and_then(|t| serde_json::from_str::<Vec<Value>>(&t).ok()).unwrap_or_default();
                        for call in &list {
                            let input = call.pointer("/function/arguments").and_then(Value::as_str).and_then(|a| serde_json::from_str::<Value>(a).ok());
                            content.push(json!({ "type": "tool_use", "id": call.get("id"), "name": call.pointer("/function/name"), "input": input.unwrap_or_else(|| json!({})) }));
                        }
                        push(&mut kept, "assistant", id, &at, content);
                    }
                    "tool" => {
                        let call = row.get::<_, Option<String>>(5).ok().flatten();
                        push(&mut kept, "user", id, &at, vec![json!({ "type": "tool_result", "tool_use_id": call, "content": text })]);
                    }
                    _ => {}
                }
            }
        }
        Ok(kept.done())
    };
    read().map_err(|_| "This chat could not be read from Hermes.".to_string())
}
