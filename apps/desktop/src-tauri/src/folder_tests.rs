// What a person gets from the folder finder. Every word and folder here is made up, and lives in a temporary folder of the test.
use crate::folder_find::{folders, read_item, Folder};
use crate::session_find::{find, Homes};
use crate::session_repo::RepoProbeCache;
use serde_json::json;
use std::fs;
use std::path::PathBuf;

struct Home(PathBuf);
impl Home {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("vyre-folders-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Home(dir.canonicalize().unwrap())
    }
    fn put(&self, path: &str, text: &str) {
        let file = self.0.join(path);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, text).unwrap();
    }
    fn at(&self, path: &str) -> String {
        self.0.join(path).to_string_lossy().into_owned()
    }
    /// A chat somebody typed while they were in `cwd`. Returns the place Claude Code keeps it.
    fn chat(&self, n: u32, cwd: &str) -> String {
        let place = format!(".claude/projects/{}", cwd.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect::<String>());
        let line = json!({"type":"user","entrypoint":"cli","cwd":cwd,"message":{"role":"user","content":format!("Question {n}")}});
        self.put(&format!("{place}/{n:08}-1111-4111-8111-111111111111.jsonl"), &format!("{line}\n"));
        place
    }
    fn found(&self) -> Vec<Folder> {
        let homes = Homes::under(&self.0);
        let chats = find(&homes, &mut RepoProbeCache::new());
        folders(&self.0, &homes, &chats)
    }
}
impl Drop for Home {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn names(f: &Folder, kind: &str) -> Vec<String> {
    f.items.iter().filter(|i| i.kind == kind).map(|i| i.name.clone()).collect()
}
fn project<'a>(all: &'a [Folder], place: &str) -> &'a Folder {
    all.iter().find(|f| f.place.as_deref() == Some(place)).unwrap()
}

#[test]
fn a_project_folder_has_its_chats_instructions_skills_and_memory_without_an_online_code_store() {
    let home = Home::new("whole");
    home.put("Work/shop/CLAUDE.md", "Always answer in Dutch.");
    home.put("Work/shop/.claude/skills/invoice/SKILL.md", "---\nname: invoice\n---\nWrite one.");
    home.put("Work/shop/.claude/skills/not-one/readme.md", "No skill here.");
    let place = home.chat(1, &home.at("Work/shop"));
    home.put(&format!("{place}/memory/MEMORY.md"), "The shop closes on Monday.");
    home.put(".claude/CLAUDE.md", "Be short.");
    home.put(".claude/skills/letters/SKILL.md", "---\nname: letters\n---\nWrite kindly.");
    let all = home.found();
    assert_eq!(all.iter().map(|f| f.kind).collect::<Vec<_>>(), ["you", "project"]);
    assert_eq!((names(&all[0], "instructions"), names(&all[0], "skill")), (vec!["CLAUDE.md".to_string()], vec!["letters".to_string()]));
    let shop = project(&all, "~/Work/shop");
    assert_eq!((shop.name.as_str(), shop.gone, shop.chats.len()), ("shop", false, 1));
    assert_eq!((names(shop, "instructions"), names(shop, "skill"), names(shop, "memory")), (vec!["CLAUDE.md".to_string()], vec!["invoice".to_string()], vec!["MEMORY.md".to_string()]));
    let memory = shop.items.iter().find(|i| i.kind == "memory").unwrap();
    assert_eq!(read_item(memory).unwrap()[0].text, "The shop closes on Monday.");
}

#[test]
fn a_folder_that_was_moved_or_deleted_still_shows_with_its_chats_and_memory() {
    let home = Home::new("gone");
    let place = home.chat(1, &home.at("Work/old"));
    home.put(&format!("{place}/memory/MEMORY.md"), "It was about bikes.");
    let all = home.found();
    let old = project(&all, "~/Work/old");
    assert_eq!((old.gone, old.chats.len(), names(old, "memory").len()), (true, 1, 1));
}

#[test]
fn two_folders_with_one_name_stay_two_and_a_working_copy_belongs_to_its_project() {
    let home = Home::new("twice");
    for (n, at) in ["Work/site", "Private/site", "Work/site/.claude/worktrees/fix-1"].iter().enumerate() {
        fs::create_dir_all(home.0.join(at)).unwrap();
        home.chat(n as u32 + 1, &home.at(at));
    }
    let all = home.found();
    assert_eq!(all.len(), 2);
    assert_eq!(project(&all, "~/Work/site").chats.len(), 2);
    assert_eq!(project(&all, "~/Private/site").chats.len(), 1);
}

#[test]
fn a_folder_whose_chats_were_thrown_away_is_found_and_nothing_else_is_taken_from_that_list() {
    let home = Home::new("list");
    home.put("Work/quiet/CLAUDE.md", "Use metric units.");
    fs::create_dir_all(home.0.join("Work/empty")).unwrap();
    home.put(".claude.json", &json!({"userID":"made-up-person","projects":{home.at("Work/quiet"):{"note":"made-up-note"},home.at("Work/empty"):{}}}).to_string());
    let all = home.found();
    assert_eq!(all.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), ["quiet"], "a folder with nothing in it is not listed");
    let page = serde_json::to_string(&all).unwrap();
    assert!(!page.contains("made-up"), "{page}");
}

#[test]
fn a_chat_in_no_folder_is_kept_apart() {
    let home = Home::new("loose");
    home.chat(1, &home.0.to_string_lossy());
    let all = home.found();
    assert_eq!((all.len(), all[0].kind, all[0].chats.len()), (1, "loose", 1));
}

#[cfg(unix)]
#[test]
fn a_shortcut_that_leads_out_and_hidden_files_never_come_along() {
    let home = Home::new("out");
    home.put("Elsewhere/private.md", "Not for anybody.");
    home.put("Elsewhere/skill/SKILL.md", "Not for anybody.");
    home.put("Work/shop/.claude/skills/invoice/SKILL.md", "Write one.");
    home.put("Work/shop/.claude/skills/invoice/.env", "HIDDEN=1");
    std::os::unix::fs::symlink(home.0.join("Elsewhere/private.md"), home.0.join("Work/shop/CLAUDE.md")).unwrap();
    std::os::unix::fs::symlink(home.0.join("Elsewhere/skill"), home.0.join("Work/shop/.claude/skills/other")).unwrap();
    home.chat(1, &home.at("Work/shop"));
    let all = home.found();
    let shop = project(&all, "~/Work/shop");
    assert_eq!(shop.items.iter().map(|i| i.name.as_str()).collect::<Vec<_>>(), ["invoice"]);
    let files = read_item(&shop.items[0]).unwrap();
    assert_eq!(files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["SKILL.md"]);
    // a folder elsewhere does not count as a skill because its SKILL.md points back in here
    home.put("Elsewhere/back/private.md", "Not for anybody.");
    std::os::unix::fs::symlink(home.0.join("Work/shop/.claude/skills/invoice/SKILL.md"), home.0.join("Elsewhere/back/SKILL.md")).unwrap();
    std::os::unix::fs::symlink(home.0.join("Elsewhere/back"), home.0.join("Work/shop/.claude/skills/back")).unwrap();
    assert_eq!(names(project(&home.found(), "~/Work/shop"), "skill"), ["invoice"]);
    // it becomes a shortcut after it was found
    home.put("Work/shop/AGENTS.md", "Be kind.");
    let all = home.found();
    let shop = project(&all, "~/Work/shop");
    let agents = shop.items.iter().find(|i| i.name == "AGENTS.md").unwrap();
    assert_eq!(read_item(agents).unwrap()[0].text, "Be kind.");
    fs::remove_file(home.0.join("Work/shop/AGENTS.md")).unwrap();
    std::os::unix::fs::symlink(home.0.join("Elsewhere/private.md"), home.0.join("Work/shop/AGENTS.md")).unwrap();
    assert!(read_item(agents).is_err());
    let skill = home.0.join("Work/shop/.claude/skills/invoice/SKILL.md");
    fs::remove_file(&skill).unwrap();
    std::os::unix::fs::symlink(home.0.join("Elsewhere/private.md"), &skill).unwrap();
    assert!(read_item(shop.items.iter().find(|i| i.kind == "skill").unwrap()).is_err());
}

#[test]
fn the_page_never_gets_the_text_or_the_file_of_an_item() {
    let home = Home::new("names");
    home.put("Work/shop/AGENTS.md", "Secret of the house.");
    home.chat(1, &home.at("Work/shop"));
    let page = serde_json::to_string(&home.found()).unwrap();
    assert!(!page.contains("Secret of the house") && !page.contains("AGENTS.md\",\"root") && !page.contains("\"path\""), "{page}");
}
