// A chat of any size comes in whole, and what can not is said with its dates. Every word here is made up.
use super::{id, meta, said, typed, Home};
use crate::session_read::Kept;
use serde_json::{json, Value};
use std::fs;

/// One typed line with its time.
fn typed_at(text: &str, at: &str) -> Value {
    let mut line = typed(text);
    line["timestamp"] = json!(at);
    line
}

#[test]
fn a_plain_chat_file_of_any_size_comes_in_to_its_last_message() {
    use std::io::{Seek, SeekFrom, Write};
    let home = Home::new("huge");
    let path = format!(".claude/projects/-work-app/{}.jsonl", id(1));
    let file = home.put(&path, &[typed_at("The first thing", "2026-12-01T08:00:00Z")]);
    // 600 MB of nothing, one line with no end to it, then the newest words
    let mut out = fs::OpenOptions::new().write(true).open(&file).unwrap();
    out.seek(SeekFrom::Start(600 * 1024 * 1024)).unwrap();
    writeln!(out, "\n{}", typed_at("The newest thing", "2026-12-30T09:00:00Z")).unwrap();
    drop(out);
    let got = home.got(&format!("claude:{}", id(1)));
    let text = got["documents"][0]["text"].as_str().unwrap();
    assert!(text.contains("The first thing") && text.contains("The newest thing"));
    assert_eq!(got["leftOut"], json!([{"reason":"long_line","from":"2026-12-01T08:00:00Z","to":"2026-12-30T09:00:00Z"}]));
}

#[test]
fn a_packed_chat_that_unpacks_past_the_limit_says_from_when_it_was_left_out() {
    use std::io::Write;
    let home = Home::new("packed-limit");
    let dir = home.0.join(".codex/sessions/2026/12/01");
    fs::create_dir_all(&dir).unwrap();
    let mut out = flate2::write::GzEncoder::new(fs::File::create(dir.join(format!("rollout-a-{}.jsonl.gz", id(2)))).unwrap(), flate2::Compression::fast());
    writeln!(out, "{}", meta(2, json!("cli"))).unwrap();
    let mut first = said("Move the price list");
    first["timestamp"] = json!("2026-12-01T08:00:00Z");
    writeln!(out, "{first}").unwrap();
    let filler = format!("{}\n", "x".repeat(1024 * 1024 - 1));
    for _ in 0..513 { out.write_all(filler.as_bytes()).unwrap(); }
    writeln!(out, "{}", said("Past the limit")).unwrap();
    out.finish().unwrap();
    let got = home.got(&format!("codex:{}", id(2)));
    assert!(!got["documents"][0]["text"].as_str().unwrap().contains("Past the limit"));
    assert_eq!(got["leftOut"], json!([{"reason":"packed_limit","from":"2026-12-01T08:00:00Z"}]));
}

#[test]
fn what_a_chat_too_big_to_keep_loses_is_said_with_its_dates() {
    let mut kept = Kept::within(1024);
    for day in 1..=20 {
        kept.push(&typed_at(&format!("day {day}"), &format!("2026-12-{day:02}T08:00:00Z")));
    }
    let (text, left) = kept.done();
    let gone = 20 - text.lines().count();
    assert_eq!(left, [json!({"reason":"oldest","from":"2026-12-01T08:00:00Z","to":format!("2026-12-{gone:02}T08:00:00Z")})]);
}
