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

#[test]
fn a_second_claude_account_brings_its_own_instructions_skills_memory_and_folders() {
    let home = Home::new("accounts");
    fs::create_dir_all(home.0.join("Work/shop")).unwrap();
    let place = home.chat(1, &home.at("Work/shop"));
    home.put(&format!("{place}/memory/MEMORY.md"), "The shop closes on Monday.");
    home.put(".claude/CLAUDE.md", "Be short.");
    let second = place.replace(".claude/", ".claude-work/");
    let line = json!({"type":"user","entrypoint":"cli","cwd":home.at("Work/shop"),"message":{"role":"user","content":"Question 2"}});
    home.put(&format!("{second}/00000002-1111-4111-8111-111111111111.jsonl"), &format!("{line}\n"));
    home.put(&format!("{second}/memory/MEMORY.md"), "Invoices go out on Friday.");
    home.put(".claude-work/CLAUDE.md", "Be formal.");
    home.put(".claude-work/skills/letters/SKILL.md", "Write kindly.");
    home.put("Work/quiet/CLAUDE.md", "Use metres.");
    home.put(".claude-work/.claude.json", &json!({"projects":{home.at("Work/quiet"):{}}}).to_string());
    let all = home.found();
    let from = |f: &Folder| f.items.iter().map(|i| (i.kind, i.account.clone(), read_item(i).unwrap()[0].text.clone())).collect::<Vec<_>>();
    let work = || Some("~/.claude-work".to_string());
    let usual = || Some("~/.claude".to_string());
    let own = |kind, account, text: &str| (kind, account, text.to_string());
    assert_eq!(from(&all[0]), [own("instructions", usual(), "Be short."), own("instructions", work(), "Be formal."), own("skill", work(), "Write kindly.")]);
    let shop = project(&all, "~/Work/shop");
    assert_eq!(shop.chats.len(), 2);
    assert_eq!(from(shop), [own("memory", usual(), "The shop closes on Monday."), own("memory", work(), "Invoices go out on Friday.")]);
    assert_eq!(names(project(&all, "~/Work/quiet"), "instructions"), ["CLAUDE.md"]);
}

#[test]
fn a_chat_held_inside_the_folder_of_an_account_makes_no_project_of_that_account() {
    let home = Home::new("inside");
    home.chat(1, &home.at("Work/shop"));
    let line = json!({"type":"user","entrypoint":"cli","cwd":home.at("Work/shop"),"message":{"role":"user","content":"Question 2"}});
    home.put(".config/second/projects/-work-shop/00000002-1111-4111-8111-111111111111.jsonl", &format!("{line}\n"));
    home.put(".config/second/CLAUDE.md", "Be formal.");
    home.put(".config/second/skills/letters/SKILL.md", "Write kindly.");
    // the usual account was used to edit the other one's settings, and its own list names that folder too
    home.chat(3, &home.at(".config/second"));
    home.chat(4, &home.at(".config/second/skills/letters"));
    home.put(".claude.json", &json!({"projects":{home.at(".config/second"):{},home.at(".claude"):{}}}).to_string());
    let all = home.found();
    assert_eq!(all.iter().map(|f| (f.kind, f.name.as_str())).collect::<Vec<_>>(), [("you", ""), ("project", "shop"), ("loose", "")]);
    assert_eq!(all[2].chats.len(), 2, "the chats themselves still come");
    let whose: Vec<_> = all.iter().flat_map(|f| &f.items).map(|i| i.account.as_deref()).collect();
    assert_eq!(whose, [Some("~/.config/second"); 2], "nothing of it stands there without its name");
}

#[test]
fn a_file_the_instructions_point_to_comes_along_and_nothing_else() {
    let home = Home::new("pointed");
    home.put("Work/shop/CLAUDE.md", "Follow @docs/style.md. See @AGENTS.md, (not (@docs/bracket.md) and mail me@docs/mail.md\n- @./docs/style.md#tone\n@gone.md @.env @.secret/plan.md @src/shop.ts @../other/rules.md @~/Work/other/rules.md\nWrite `@docs/code.md` so.\n```\n@docs/block.md\n```\n@.claude/rules/tax.md");
    home.put("Work/shop/AGENTS.md", "Be kind.");
    home.put("Work/shop/docs/style.md", "Short words. @words/names.md @../CLAUDE.md");
    home.put("Work/shop/docs/words/names.md", "We say client.");
    home.put("Work/shop/.claude/rules/tax.md", "Add tax.");
    for not in ["docs/bracket.md", "docs/mail.md", "docs/code.md", "docs/block.md", "docs/nobody.md", ".env", ".secret/plan.md", "src/shop.ts"] { home.put(&format!("Work/shop/{not}"), "Not this."); }
    home.put("Work/other/rules.md", "Of another project.");
    home.chat(1, &home.at("Work/shop"));
    home.put(".claude/CLAUDE.md", "@house.md @../Work/other/rules.md @second/CLAUDE.md");
    home.put(".claude/house.md", "Be short.");
    let all = home.found();
    assert_eq!(names(project(&all, "~/Work/shop"), "instructions"), ["CLAUDE.md", "docs/style.md", "AGENTS.md", ".claude/rules/tax.md", "docs/words/names.md"]);
    assert_eq!(names(&all[0], "instructions"), ["CLAUDE.md", "house.md"]);
    assert_eq!(all[0].items[1].account.as_deref(), Some("~/.claude"));
    assert_eq!(read_item(&project(&all, "~/Work/shop").items[1]).unwrap()[0].text, "Short words. @words/names.md @../CLAUDE.md");
}

#[cfg(unix)]
#[test]
fn a_file_pointed_to_never_leads_out_or_into_another_account() {
    let home = Home::new("pointed-out");
    home.put("Elsewhere/private.md", "Not for anybody.");
    home.put("Work/shop/CLAUDE.md", "@docs/private.md @claude/notes.md");
    fs::create_dir_all(home.0.join("Work/shop/docs")).unwrap();
    std::os::unix::fs::symlink(home.0.join("Elsewhere/private.md"), home.0.join("Work/shop/docs/private.md")).unwrap();
    // an account whose folder is kept inside a project
    home.put("Work/shop/claude/notes.md", "Of the account.");
    home.put("Work/shop/claude/projects/x/00000009-1111-4111-8111-111111111111.jsonl", "");
    std::os::unix::fs::symlink(home.0.join("Work/shop/claude"), home.0.join(".claude")).unwrap();
    home.chat(1, &home.at("Work/shop"));
    assert_eq!(names(project(&home.found(), "~/Work/shop"), "instructions"), ["CLAUDE.md"]);
}

#[test]
fn a_long_chain_of_files_that_point_on_stops() {
    let home = Home::new("chain");
    home.chat(1, &home.at("Work/shop"));
    home.put("Work/shop/CLAUDE.md", "@n1.md");
    for n in 1..9 { home.put(&format!("Work/shop/n{n}.md"), &format!("@n{}.md", n + 1)); }
    home.put("Work/shop/AGENTS.md", &(0..50).map(|n| format!("@m{n}.md\n")).collect::<String>());
    for n in 0..50 { home.put(&format!("Work/shop/m{n}.md"), "x"); }
    let got = names(project(&home.found(), "~/Work/shop"), "instructions");
    assert_eq!((got.iter().filter(|n| n.starts_with('n')).count(), got.iter().filter(|n| n.starts_with('m')).count()), (5, 20));
}

#[test]
fn a_chat_held_in_a_work_copy_inside_an_accounts_folder_belongs_to_the_real_project() {
    let home = Home::new("copy");
    let git = |at: &str, args: &[&str]| {
        let done = std::process::Command::new("git").arg("-C").arg(home.0.join(at)).args(["-c", "user.name=t", "-c", "user.email=t@example.com"]).args(args).output().unwrap();
        assert!(done.status.success(), "{}", String::from_utf8_lossy(&done.stderr));
    };
    home.put("Work/shop/CLAUDE.md", "Use pnpm.");
    git("Work/shop", &["init", "-q"]);
    git("Work/shop", &["add", "."]);
    git("Work/shop", &["commit", "-q", "-m", "one"]);
    home.put(".claude/CLAUDE.md", "Be brief.");
    git("Work/shop", &["worktree", "add", "-q", "../../.claude/copies/fix"]);
    home.chat(1, &home.at(".claude/copies/fix"));
    // a repository of its own in there stays nobody's project
    home.put(".claude/skills/letters/SKILL.md", "Write kindly.");
    git(".claude/skills/letters", &["init", "-q"]);
    home.chat(2, &home.at(".claude/skills/letters"));
    let all = home.found();
    assert_eq!(all.iter().map(|f| (f.kind, f.name.as_str(), f.chats.len())).collect::<Vec<_>>(), [("you", "", 0), ("project", "shop", 1), ("loose", "", 1)]);
    assert_eq!(project(&all, "~/Work/shop").items.len(), 1);
}

#[test]
fn many_chats_inside_an_accounts_folder_leave_room_to_look_up_the_projects() {
    let home = Home::new("many");
    let git = |args: &[&str]| assert!(std::process::Command::new("git").arg("-C").arg(home.0.join("Work/zshop")).args(args).output().unwrap().status.success());
    home.put("Work/zshop/sub/note.md", "x");
    git(&["init", "-q"]);
    git(&["remote", "add", "origin", "https://example.com/acme/zshop.git"]);
    home.chat(900, &home.at("Work/zshop/sub"));
    for n in 0..140 {
        home.chat(n, &home.at(".claude"));
        // and as many different folders
        home.put(&format!(".claude/drafts/d{n}/note.md"), "x");
        home.chat(200 + n, &home.at(&format!(".claude/drafts/d{n}")));
    }
    let all = home.found();
    let shop = project(&all, "~/Work/zshop");
    assert_eq!((shop.chats.len(), shop.git_origin_url.as_deref()), (1, Some("https://example.com/acme/zshop.git")));
}

#[test]
fn a_home_folder_that_is_itself_a_work_copy_makes_no_project_of_the_accounts_chats() {
    let home = Home::new("settings");
    home.put("Work/dotfiles/.git/worktrees/home/HEAD", "ref: refs/heads/main");
    home.put(".git", &format!("gitdir: {}\n", home.at("Work/dotfiles/.git/worktrees/home")));
    home.chat(1, &home.at(".claude"));
    let all = home.found();
    assert_eq!(all.iter().map(|f| (f.kind, f.chats.len())).collect::<Vec<_>>(), [("loose", 1)]);
}

#[test]
fn a_file_the_global_instructions_point_to_from_the_home_folder_comes_along() {
    let home = Home::new("pointed-home");
    home.put(".claude/CLAUDE.md", "@~/.claude/house.md @~/Documents/private.md");
    home.put(".claude/house.md", "Be short.");
    home.put("Documents/private.md", "Not an instruction of this account.");
    let all = home.found();
    let you = all.iter().find(|f| f.kind == "you").unwrap();
    assert_eq!(names(you, "instructions"), ["CLAUDE.md", "house.md"]);
}

#[test]
fn instruction_files_in_folders_inside_a_project_are_counted_and_not_read() {
    let home = Home::new("inner");
    home.put("Work/shop/CLAUDE.md", "Use pnpm. @docs/AGENTS.md");
    home.put("Work/shop/docs/AGENTS.md", "Comes along, so it is not counted.");
    home.put("Work/shop/api/CLAUDE.md", "Return JSON.");
    home.put("Work/shop/api/deep/er/AGENTS.md", "Be kind.");
    home.put("Work/shop/empty/CLAUDE.md", "");
    home.put("Work/shop/node_modules/x/CLAUDE.md", "Not theirs.");
    home.put("Work/shop/.hidden/CLAUDE.md", "Not looked at.");
    home.put("Work/shop/web/CLAUDE.md", "Its own project.");
    home.put("Work/shop/web/admin/CLAUDE.md", "Counted once, for the web project.");
    home.chat(1, &home.at("Work/shop"));
    home.chat(2, &home.at("Work/shop/web"));
    #[cfg(unix)]
    std::os::unix::fs::symlink(home.0.join("Work/shop/api"), home.0.join("Work/shop/again")).unwrap();
    let all = home.found();
    assert_eq!(project(&all, "~/Work/shop").inner, 2);
    assert_eq!(project(&all, "~/Work/shop/web").inner, 1);
}
