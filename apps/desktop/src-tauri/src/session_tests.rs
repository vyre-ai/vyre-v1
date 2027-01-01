// What a person gets from the chat finder: their own chats of every AI app, never the ones agents had. Fixtures only: every word here is made up.
use crate::session_find::{apps, blocked, find, Homes};
use crate::session_read::{read, Kept};
use crate::session_repo::RepoProbeCache;
use rusqlite::Connection;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};

struct Home(PathBuf);
impl Home {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("vyre-find-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Home(dir.canonicalize().unwrap())
    }
    fn put(&self, path: &str, lines: &[Value]) -> PathBuf {
        let file = self.0.join(path);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, lines.iter().map(|l| format!("{l}\n")).collect::<String>()).unwrap();
        file
    }
    fn homes(&self) -> Homes {
        Homes::under(&self.0)
    }
    fn keys(&self) -> Vec<String> {
        let mut keys: Vec<String> = find(&self.homes(), &mut RepoProbeCache::new()).into_iter().map(|s| s.session_key).collect();
        keys.sort();
        keys
    }
    fn read(&self, key: &str) -> String {
        self.got(key)["documents"][0]["text"].as_str().unwrap().to_string()
    }
    fn got(&self, key: &str) -> Value {
        let all = find(&self.homes(), &mut RepoProbeCache::new());
        let source = all.iter().find(|s| s.session_key == key).unwrap();
        read(source, &self.homes()).unwrap()
    }
}
impl Drop for Home {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn id(n: u32) -> String {
    format!("{n:08}-1111-4111-8111-111111111111")
}
fn typed(text: &str) -> Value {
    json!({"type":"user","entrypoint":"cli","cwd":"/work/app","message":{"role":"user","content":text}})
}
fn meta(n: u32, source: Value) -> Value {
    json!({"type":"session_meta","payload":{"id":id(n),"cwd":"/work/app","source":source}})
}
fn said(text: &str) -> Value {
    json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":text}]}})
}

#[test]
fn claude_code_keeps_what_a_person_typed_and_leaves_agents_out() {
    let home = Home::new("claude");
    home.put(&format!(".claude/projects/-work-app/{}.jsonl", id(1)), &[typed("Fix the login bug")]);
    home.put(&format!(".claude/projects/-work-app/{}.jsonl", id(2)), &[json!({"type":"user","entrypoint":"sdk-cli","message":{"content":"Review this"}})]);
    home.put(&format!(".claude/projects/-work-app/agent-{}.jsonl", id(3)), &[typed("Look around")]);
    home.put(&format!(".claude/projects/-work-app/{}/subagents/agent-{}.jsonl", id(1), id(4)), &[typed("Look around")]);
    home.put(&format!(".claude/projects/-work-app/{}.jsonl", id(5)), &[json!({"type":"file-history-snapshot"})]);
    home.put(&format!(".claude/projects/-work-app/{}.jsonl", id(6)), &[typed("<command-name>/clear</command-name>")]);
    assert_eq!(home.keys(), [format!("claude:{}", id(1))]);
}

#[test]
fn codex_is_found_from_its_files_and_one_damaged_file_hides_nothing_else() {
    let home = Home::new("codex");
    home.put(&format!(".codex/sessions/2026/12/01/rollout-a-{}.jsonl", id(1)), &[meta(1, json!("cli")), said("Add dark mode")]);
    home.put(&format!(".codex/archived_sessions/rollout-b-{}.jsonl", id(2)), &[meta(2, json!("vscode")), said("Rename the button")]);
    home.put(&format!(".codex/sessions/2026/12/01/rollout-c-{}.jsonl", id(3)), &[meta(3, json!("exec")), said("Run the checks")]);
    home.put(&format!(".codex/sessions/2026/12/01/rollout-d-{}.jsonl", id(4)), &[meta(4, json!({"subagent":{"other":"review"}})), said("Check this")]);
    fs::write(home.0.join(".codex/sessions/2026/12/01/rollout-e-broken.jsonl"), [0xff, 0xfe, 0x00]).unwrap();
    assert_eq!(home.keys(), [format!("codex:{}", id(1)), format!("codex:{}", id(2))]);
}

#[test]
fn cowork_chats_come_with_their_words() {
    let home = Home::new("cowork");
    let base = "Library/Application Support/Claude/local-agent-mode-sessions/org/user";
    home.put(&format!("{base}/local_aa.json"), &[json!({"sessionId":"local_aa","cliSessionId":id(1),"title":"Plan the launch","lastActivityAt":1760000000000_i64})]);
    home.put(&format!("{base}/local_aa/.claude/projects/-x/{}.jsonl", id(1)), &[typed("Plan the launch")]);
    home.put(&format!("{base}/local_bb.json"), &[json!({"sessionId":"local_bb","cliSessionId":id(2),"title":"A helper","parentSessionId":"local_aa"})]);
    home.put(&format!("{base}/local_bb/.claude/projects/-x/{}.jsonl", id(2)), &[typed("Help")]);
    let key = format!("cowork:{}", id(1));
    assert_eq!(home.keys(), [key.clone()]);
    assert!(home.read(&key).contains("Plan the launch"));
}

#[test]
fn grok_keeps_the_persons_words_and_leaves_agents_and_injected_text_out() {
    let home = Home::new("grok");
    let dir = format!(".grok/sessions/%2Fwork/{}", id(1));
    home.put(&format!("{dir}/summary.json"), &[json!({"info":{"id":id(1),"cwd":"/work/app"},"session_summary":"Tidy the shop page","created_at":"2026-10-24T14:40:37Z"})]);
    home.put(&format!("{dir}/chat_history.jsonl"), &[
        json!({"type":"system","content":"You are Grok"}),
        json!({"type":"user","synthetic_reason":"project_instructions","content":"Secret rules"}),
        json!({"type":"user","content":[{"type":"text","text":"Tidy the shop page"}]}),
        json!({"type":"assistant","content":"Done."}),
    ]);
    let other = format!(".grok/sessions/%2Fwork/{}", id(2));
    home.put(&format!("{other}/summary.json"), &[json!({"info":{"id":id(2)},"session_summary":"Helper","session_kind":"subagent"})]);
    home.put(&format!("{other}/chat_history.jsonl"), &[json!({"type":"user","content":"Help"})]);
    let key = format!("grok:{}", id(1));
    assert_eq!(home.keys(), [key.clone()]);
    let text = home.read(&key);
    assert!(text.contains("Tidy the shop page") && text.contains("Done."));
    assert!(!text.contains("Secret rules") && !text.contains("You are Grok"));
}

fn opencode(home: &Home) -> Connection {
    let dir = home.0.join(".local/share/opencode");
    fs::create_dir_all(&dir).unwrap();
    let db = Connection::open(dir.join("opencode.db")).unwrap();
    db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;
        CREATE TABLE session_v2(id TEXT, parent_id TEXT, directory TEXT, title TEXT, time_created INTEGER, time_updated INTEGER);
        CREATE TABLE session_message(id TEXT, session_id TEXT, type TEXT, seq INTEGER, time_created INTEGER, data TEXT);
        INSERT INTO session_v2 VALUES ('ses_mine',NULL,'/work/app','Price list',1760000000000,1760000001000);
        INSERT INTO session_v2 VALUES ('ses_child','ses_mine','/work/app','Helper',1,2);
        INSERT INTO session_message VALUES ('m1','ses_mine','user',1,1760000000000,'{\"text\":\"Make a price list\"}');
        INSERT INTO session_message VALUES ('m2','ses_mine','assistant',2,1760000000500,'{\"content\":[{\"type\":\"reasoning\",\"text\":\"private thought\"},{\"type\":\"text\",\"text\":\"Here it is.\"}]}');
        INSERT INTO session_message VALUES ('m3','ses_child','user',1,2,'{\"text\":\"Help\"}');").unwrap();
    db
}

#[test]
fn opencode_is_read_while_it_is_in_use_and_nothing_is_written() {
    let home = Home::new("opencode");
    let writer = opencode(&home);
    let before = fs::read(home.0.join(".local/share/opencode/opencode.db")).unwrap();
    assert_eq!(home.keys(), ["opencode:ses_mine"]);
    let text = home.read("opencode:ses_mine");
    assert!(text.contains("Make a price list") && text.contains("Here it is."));
    assert!(!text.contains("private thought"));
    assert_eq!(fs::read(home.0.join(".local/share/opencode/opencode.db")).unwrap(), before);
    drop(writer);
}

#[test]
fn a_very_large_chat_comes_in_without_its_long_outputs() {
    let home = Home::new("large");
    let output = "x".repeat(3 * 1024 * 1024);
    let mut lines = vec![typed("Build the report")];
    for n in 0..4 {
        lines.push(json!({"type":"assistant","message":{"role":"assistant","content":[{"type":"tool_use","id":format!("t{n}"),"name":"Bash","input":{"command":"make"}}]}}));
        lines.push(json!({"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":format!("t{n}"),"content":output}]}}));
    }
    lines.push(json!({"type":"assistant","message":{"role":"assistant","content":"The report is ready."}}));
    home.put(&format!(".claude/projects/-work-app/{}.jsonl", id(1)), &lines);
    let text = home.read(&format!("claude:{}", id(1)));
    assert!(text.contains("Build the report") && text.contains("The report is ready."));
    assert!(text.len() < 64 * 1024, "{}", text.len());
}

#[test]
fn a_chat_with_more_words_than_fit_keeps_the_newest() {
    let mut kept = Kept::within(1024);
    kept.push(&typed("The very first thing"));
    for n in 0..50 {
        kept.push(&typed(&format!("part {n} of the talk")));
    }
    let text = kept.done().0;
    assert!(text.len() <= 1024 && text.len() > 512, "{}", text.len());
    assert!(text.contains("part 49 ") && text.contains("part 48 ") && !text.contains("The very first thing"));
}

#[test]
fn a_half_written_last_line_does_not_stop_a_chat() {
    let home = Home::new("half");
    let file = home.put(&format!(".claude/projects/-work-app/{}.jsonl", id(1)), &[typed("Fix the login bug")]);
    let mut text = fs::read_to_string(&file).unwrap();
    text.push_str("{\"type\":\"assistant\",\"mess");
    fs::write(&file, text).unwrap();
    assert!(home.read(&format!("claude:{}", id(1))).contains("Fix the login bug"));
}

#[test]
fn one_apps_copy_of_another_apps_chat_is_listed_once() {
    let home = Home::new("twice");
    let words = "Please move the whole price list to the new page";
    home.put(&format!(".claude/projects/-work-app/{}.jsonl", id(1)), &[typed(words)]);
    home.put(&format!(".codex/sessions/2026/12/01/rollout-a-{}.jsonl", id(2)), &[meta(2, json!("cli")), said(words)]);
    assert_eq!(home.keys(), [format!("claude:{}", id(1))]);
}

#[test]
fn a_chat_that_was_given_a_name_is_still_known_as_the_one_another_app_copied() {
    let home = Home::new("twice-named");
    let words = "Please move the whole price list to the new page";
    for (n, line) in [json!({"type":"ai-title","aiTitle":"Move price list"}), json!({"type":"custom-title","customTitle":"Prices"}), json!({"type":"summary","summary":"The price list was moved"})].iter().enumerate() {
        let n = n as u32 * 2 + 1;
        let words = format!("{words}, part {n}");
        home.put(&format!(".claude/projects/-work-app/{}.jsonl", id(n)), &[line.clone(), typed(&words)]);
        home.put(&format!(".codex/sessions/2026/12/01/rollout-a-{}.jsonl", id(n + 1)), &[meta(n + 1, json!("cli")), said(&words)]);
    }
    let mut keys = home.keys();
    keys.sort();
    assert_eq!(keys, [1, 3, 5].map(|n| format!("claude:{}", id(n))));
}

#[test]
#[cfg(unix)]
fn a_shortcut_out_of_an_apps_folder_is_not_followed() {
    let home = Home::new("link");
    let outside = home.put(&format!("elsewhere/{}.jsonl", id(1)), &[typed("Not an app's chat")]);
    fs::create_dir_all(home.0.join(".claude/projects/-work-app")).unwrap();
    std::os::unix::fs::symlink(&outside, home.0.join(format!(".claude/projects/-work-app/{}.jsonl", id(1)))).unwrap();
    assert!(home.keys().is_empty());
}

#[test]
fn before_the_press_only_which_apps_are_there_is_said() {
    let home = Home::new("apps");
    assert!(apps(&home.homes()).is_empty());
    opencode(&home);
    fs::create_dir_all(home.0.join(".claude/projects")).unwrap();
    assert_eq!(apps(&home.homes()), ["claude", "opencode"]);
}

#[test]
fn nothing_outside_the_app_folders_is_read() {
    let home = Home::new("outside");
    home.put(&format!(".claude/projects/-work-app/{}.jsonl", id(1)), &[typed("Fix the login bug")]);
    let mut source = find(&home.homes(), &mut RepoProbeCache::new()).remove(0);
    source.transcript_path = home.put("elsewhere/secret.jsonl", &[typed("secret")]).to_string_lossy().into_owned();
    assert!(read(&source, &home.homes()).is_err());
    let _: &Path = &home.0;
}

/// A Codex chat of two lines, packed with zstd: "Ship the packed chat".
const PACKED: &[u8] = &[0x28, 0xb5, 0x2f, 0xfd, 0x04, 0x68, 0xf5, 0x04, 0x00, 0x92, 0xca, 0x1f, 0x19, 0x70, 0x6f, 0x0e, 0xa8, 0xb1, 0x2f, 0x76, 0x96, 0x39, 0x42, 0xab, 0xdc, 0xe9, 0x92, 0x00, 0x80, 0x39, 0x21, 0x25, 0xb9, 0xd4, 0xe9, 0xad, 0x27, 0x02, 0x40, 0xad, 0x4b, 0x7d, 0xbb, 0xe7, 0x05, 0xcd, 0x42, 0xcf, 0xcd, 0x60, 0x9f, 0x0e, 0x26, 0x7c, 0x92, 0xb7, 0xb3, 0x77, 0xb5, 0xcd, 0xf4, 0x34, 0x23, 0x54, 0xda, 0x3b, 0x6e, 0x47, 0x49, 0x97, 0xa7, 0xb7, 0x6f, 0x24, 0xe9, 0xd9, 0xd7, 0x71, 0xcc, 0x2b, 0x49, 0xdb, 0x90, 0x59, 0x8e, 0x72, 0xf2, 0x52, 0xa0, 0xd6, 0xc3, 0xe8, 0xbd, 0x7d, 0x1f, 0x9d, 0x24, 0x9f, 0x7d, 0x4e, 0x37, 0x40, 0x54, 0x52, 0xc3, 0xdb, 0x1b, 0xea, 0x9d, 0xbd, 0x40, 0x0c, 0xa1, 0x10, 0x0e, 0xe2, 0xed, 0x0d, 0xfc, 0xd5, 0xde, 0x38, 0x19, 0x59, 0x6e, 0x9e, 0xdd, 0xf5, 0x4a, 0x4c, 0x94, 0x90, 0x79, 0xf9, 0xed, 0x3b, 0xad, 0xfe, 0x15, 0x0b, 0x00, 0x2a, 0xe2, 0x3b, 0xad, 0x13, 0x0d, 0x81, 0x8b, 0x16, 0x40, 0x1d, 0xfc, 0x97, 0x0e, 0xe5, 0x5d, 0x3b, 0x10, 0x0c, 0x25, 0x68, 0x00, 0xb8, 0x0c, 0x40, 0x0f, 0x3a, 0xce, 0x11, 0xdf];

fn put_bytes(home: &Home, path: &str, bytes: &[u8]) {
    let file = home.0.join(path);
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    fs::write(file, bytes).unwrap();
}

#[test]
fn a_packed_codex_chat_is_found_and_read() {
    let home = Home::new("packed");
    put_bytes(&home, &format!(".codex/sessions/2026/12/01/rollout-a-{}.jsonl.zst", id(7)), PACKED);
    let key = format!("codex:{}", id(7));
    assert_eq!(home.keys(), [key.clone()]);
    assert!(home.read(&key).contains("Ship the packed chat"));
}

#[test]
fn a_packed_file_that_is_broken_or_asks_for_huge_memory_hides_no_other_chat() {
    let home = Home::new("bomb");
    // a frame header that asks for a window of terabytes, and one cut in half
    put_bytes(&home, &format!(".codex/sessions/rollout-b-{}.jsonl.zst", id(8)), &[0x28, 0xb5, 0x2f, 0xfd, 0x00, 0xf8, 0x01, 0x00, 0x00]);
    put_bytes(&home, &format!(".codex/sessions/rollout-c-{}.jsonl.zst", id(9)), &PACKED[..20]);
    put_bytes(&home, &format!(".codex/sessions/rollout-a-{}.jsonl.zst", id(7)), PACKED);
    assert_eq!(home.keys(), [format!("codex:{}", id(7))]);
}

#[cfg(unix)]
#[test]
fn an_app_whose_folder_can_not_be_read_is_named() {
    use std::os::unix::fs::PermissionsExt;
    let home = Home::new("locked");
    home.put(&format!(".claude/projects/-work-app/{}.jsonl", id(1)), &[typed("Fix the login bug")]);
    home.put(&format!(".codex/sessions/2026/rollout-a-{}.jsonl", id(2)), &[meta(2, json!("cli")), said("Add dark mode")]);
    assert!(blocked(&home.homes()).is_empty());
    let shut = home.0.join(".codex/sessions/2026");
    fs::set_permissions(&shut, fs::Permissions::from_mode(0o000)).unwrap();
    let named = blocked(&home.homes());
    fs::set_permissions(&shut, fs::Permissions::from_mode(0o755)).unwrap();
    assert_eq!(named, ["codex"]);
}

#[test]
fn a_branched_codex_chat_keeps_its_own_id_beside_the_one_it_came_from() {
    let home = Home::new("branch");
    home.put(&format!(".codex/sessions/2026/12/01/rollout-a-{}.jsonl", id(2)), &[meta(2, json!("cli")), said("Plan the spring launch")]);
    home.put(&format!(".codex/sessions/2026/12/02/rollout-b-{}.jsonl", id(3)), &[meta(3, json!("cli")), meta(2, json!("exec")), said("Now the autumn one")]);
    assert_eq!(home.keys(), [format!("codex:{}", id(2)), format!("codex:{}", id(3))]);
}

#[test]
fn the_summary_claude_writes_for_itself_is_not_the_persons_words() {
    let home = Home::new("summary");
    let mut summary = typed("Here is what happened before");
    summary["isCompactSummary"] = json!(true);
    home.put(&format!(".claude/projects/-work-app/{}.jsonl", id(1)), &[typed("Fix the login bug"), summary]);
    let text = home.read(&format!("claude:{}", id(1)));
    assert!(text.contains("Fix the login bug") && !text.contains("happened before"));
}

#[test]
#[cfg(unix)]
fn a_chat_folder_kept_somewhere_else_is_said_to_be_unreadable() {
    let home = Home::new("moved");
    let away = Home::new("moved-away");
    fs::create_dir_all(home.0.join(".claude")).unwrap();
    std::os::unix::fs::symlink(&away.0, home.0.join(".claude/projects")).unwrap();
    assert_eq!(blocked(&home.homes()), ["claude"]);
}

#[test]
fn a_second_claude_account_is_found_by_what_is_in_its_folder_and_says_which_it_is() {
    let home = Home::new("accounts");
    home.put(&format!(".claude/projects/-work-app/{}.jsonl", id(1)), &[typed("Fix the login bug")]);
    home.put(&format!(".claude-work/projects/-work-app/{}.jsonl", id(2)), &[typed("Write the invoice")]);
    home.put(&format!(".config/second/projects/-work-app/{}.jsonl", id(3)), &[typed("Plan the week")]);
    // a folder of somebody's own projects is not an account
    home.put("Work/projects/shop/notes.jsonl", &[typed("Not a chat")]);
    let mut found: Vec<_> = find(&home.homes(), &mut RepoProbeCache::new()).into_iter().map(|s| (s.session_key, s.account)).collect();
    found.sort();
    let at = |n, account: Option<&str>| (format!("claude:{}", id(n)), account.map(ToOwned::to_owned));
    assert_eq!(found, [at(1, Some("~/.claude")), at(2, Some("~/.claude-work")), at(3, Some("~/.config/second"))]);
    assert!(home.read(&format!("claude:{}", id(2))).contains("Write the invoice"));
    assert_eq!(home.homes().claude_more.len(), 2);
}

#[test]
fn a_claude_account_with_another_name_is_found_without_the_usual_folder() {
    let home = Home::new("onlyother");
    home.put(&format!(".claude-work/projects/-work-app/{}.jsonl", id(2)), &[typed("Write the invoice")]);
    assert_eq!(apps(&home.homes()), ["claude"]);
    assert_eq!(home.keys(), [format!("claude:{}", id(2))]);
}

#[test]
fn a_copy_of_an_account_brings_no_chat_twice_and_the_usual_folder_keeps_it() {
    let home = Home::new("backup");
    for dir in [".claude", ".claude-backup"] { home.put(&format!("{dir}/projects/-work-app/{}.jsonl", id(1)), &[typed("Fix the login bug")]); }
    let found = find(&home.homes(), &mut RepoProbeCache::new());
    assert_eq!((found.len(), found[0].account.as_deref()), (1, Some("~/.claude")));
}

#[test]
fn folders_the_mac_asks_permission_for_and_the_bin_are_never_looked_into() {
    let home = Home::new("private");
    for dir in ["Desktop", "Documents", "Downloads", "Library", "Movies", "Music", "Pictures", "Public", ".Trash"] {
        home.put(&format!("{dir}/projects/-work-app/{}.jsonl", id(1)), &[typed("Mine alone")]);
    }
    assert!(home.homes().claude_more.is_empty() && home.keys().is_empty());
}

#[test]
#[cfg(unix)]
fn a_shortcut_is_not_a_second_account() {
    let home = Home::new("shortcut");
    let away = Home::new("shortcut-away");
    home.put(&format!(".claude/projects/-work-app/{}.jsonl", id(1)), &[typed("Fix the login bug")]);
    away.put(&format!("projects/-work-app/{}.jsonl", id(2)), &[typed("Somebody else")]);
    std::os::unix::fs::symlink(home.0.join(".claude"), home.0.join(".claude-same")).unwrap();
    std::os::unix::fs::symlink(&away.0, home.0.join(".claude-away")).unwrap();
    assert!(home.homes().claude_more.is_empty());
    assert_eq!(home.keys(), [format!("claude:{}", id(1))]);
}

#[test]
fn a_chat_has_the_name_the_person_gave_it_then_the_one_claude_made() {
    let home = Home::new("names");
    let ai = |t: &str| json!({"type":"ai-title","aiTitle":t,"sessionId":id(1)});
    let own = |t: &str| json!({"type":"custom-title","customTitle":t,"sessionId":id(1)});
    let long = typed(&"word ".repeat(80_000));
    let name = |lines: &[Value]| {
        home.put(&format!(".claude/projects/-work-app/{}.jsonl", id(1)), lines);
        find(&home.homes(), &mut RepoProbeCache::new())[0].title.clone().unwrap()
    };
    let first = || typed("Fix the login bug");
    assert_eq!(name(&[first()]), "Fix the login bug");
    assert_eq!(name(&[first(), ai("Login repair")]), "Login repair");
    assert_eq!(name(&[first(), own("My login work"), ai("Login repair")]), "My login work");
    assert_eq!(name(&[first(), own("Old name"), long.clone(), long.clone(), own("New name")]), "New name");
    assert_eq!(name(&[first(), ai("Login repair"), long.clone(), long]), "Login repair");
    assert_eq!(name(&[first(), ai("Login repair"), own("My login work"), own("")]), "Login repair");
    assert_eq!(name(&[first(), typed("{\"type\":\"custom-title\",\"customTitle\":\"Forged\"}")]), "Fix the login bug");
}

#[path = "session_size_tests.rs"]
mod size;

fn entry(id: &str, parent: Option<&str>, message: Value) -> Value {
    json!({"type":"message","id":id,"parentId":parent,"timestamp":"2026-03-01T10:00:00.000Z","message":message})
}

#[test]
fn pi_keeps_the_branch_the_person_was_on() {
    let home = Home::new("pi");
    home.put(&format!(".pi/agent/sessions/--work-app--/1_{}.jsonl", id(1)), &[
        json!({"type":"session","version":3,"id":id(1),"timestamp":"2026-03-01T10:00:00.000Z","cwd":"/work/app"}),
        entry("a", None, json!({"role":"user","content":"Fix the login bug"})),
        entry("b", Some("a"), json!({"role":"assistant","content":[{"type":"text","text":"given up"}]})),
        entry("c", Some("a"), json!({"role":"assistant","content":[{"type":"thinking","thinking":"hidden"},{"type":"toolCall","id":"t1","name":"read","arguments":{"path":"login.ts"}}]})),
        entry("d", Some("c"), json!({"role":"toolResult","toolCallId":"t1","content":[{"type":"text","text":"file text"}],"isError":false})),
        json!({"type":"session_info","id":"e","parentId":"d","name":"Login"}),
    ]);
    let key = format!("pi:{}", id(1));
    assert_eq!(home.keys(), [key.clone()]);
    assert_eq!(apps(&home.homes()), ["pi"]);
    let text = home.read(&key);
    assert!(text.contains("Fix the login bug") && text.contains("login.ts") && text.contains("file text"), "{text}");
    assert!(!text.contains("given up") && !text.contains("hidden"), "{text}");
    assert_eq!(home.got(&key)["source"]["title"], "Login");
}

#[test]
fn hermes_joins_a_shortened_chat_and_leaves_out_programs_and_helpers() {
    let home = Home::new("hermes");
    for (folder, id_of) in [(".hermes", "one"), (".hermes/profiles/work", "other")] {
        fs::create_dir_all(home.0.join(folder)).unwrap();
        let db = Connection::open(home.0.join(folder).join("state.db")).unwrap();
        db.execute_batch("CREATE TABLE sessions (id TEXT PRIMARY KEY, source TEXT NOT NULL, parent_session_id TEXT, model_config TEXT, end_reason TEXT, title TEXT, cwd TEXT, git_branch TEXT, started_at REAL NOT NULL);
            CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT, tool_call_id TEXT, tool_calls TEXT, timestamp REAL NOT NULL, active INTEGER NOT NULL DEFAULT 1, compacted INTEGER NOT NULL DEFAULT 0);").unwrap();
        let session = |id: &str, source: &str, parent: Option<&str>, marks: Option<&str>, ended: Option<&str>| {
            db.execute("INSERT INTO sessions VALUES (?1, ?2, ?3, ?4, ?5, NULL, '/work/app', NULL, 1000.0)", rusqlite::params![id, source, parent, marks, ended]).unwrap();
        };
        let say = |sid: &str, role: &str, content: &str, calls: Option<&str>, active: i64| {
            db.execute("INSERT INTO messages (session_id, role, content, tool_calls, timestamp, active) VALUES (?1, ?2, ?3, ?4, 1001.5, ?5)", rusqlite::params![sid, role, content, calls, active]).unwrap();
        };
        session(id_of, "cli", None, None, Some("compression"));
        say(id_of, "user", &format!("Plan the trip {id_of}"), None, 1);
        say(id_of, "user", "taken back", None, 0);
        if id_of == "one" {
            session("later", "cli", Some("one"), None, None);
            say("later", "assistant", "Here is the plan", Some(r#"[{"id":"c1","type":"function","function":{"name":"terminal","arguments":"{\"command\":\"ls trips\"}"}}]"#), 1);
            say("later", "tool", "kyoto.md", None, 1);
            session("helper", "cli", Some("later"), Some(r#"{"_delegate_from":"later"}"#), None);
            say("helper", "user", "Helper work", None, 1);
            session("job", "cron", None, None, None);
            say("job", "user", "Nightly report", None, 1);
        }
    }
    assert_eq!(home.keys(), ["hermes:one", "hermes:other"]);
    let text = home.read("hermes:one");
    assert!(text.contains("Plan the trip one") && text.contains("Here is the plan") && text.contains("ls trips") && text.contains("kyoto.md"), "{text}");
    assert!(!text.contains("taken back") && !text.contains("Helper work"), "{text}");
    assert!(home.read("hermes:other").contains("Plan the trip other"));
}
