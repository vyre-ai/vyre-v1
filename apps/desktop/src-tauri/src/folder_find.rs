// Finds what a person has set up around their work with AI apps on this computer: for each project folder its chats, instructions, skills and saved memory, and what they use in every project.
// Read only. The page gets names and sizes; the text of one thing is read by its key, after the person chose it. Shortcuts that lead out of a folder are not followed.
use crate::folder_inner::inner_instructions;
use crate::folder_pointed::{pointed, HOPS, MOST};
use crate::session_files::{contained_file, contained_files};
use crate::session_find::{all_found, Homes, SessionSource};
use crate::session_place::{from_home, inside, is_top, plain};
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// One text file that is longer is not an instruction or a memory.
const MAX_TEXT: u64 = 512 * 1024;
const MAX_SKILL: u64 = 3 * 1024 * 1024;
const MAX_SKILL_FILES: usize = 200;
/// The list of folders Claude Code keeps can be big; past this it is not read.
const MAX_SETTINGS: u64 = 64 * 1024 * 1024;
const WORKTREES: &str = "/.claude/worktrees/";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderItem {
    pub key: String,
    /// "instructions", "skill" or "memory".
    pub kind: &'static str,
    pub name: String,
    pub bytes: u64,
    /// The folder of the Claude account it belongs to (~/.claude, ~/.claude-work); nothing for what belongs to none.
    pub account: Option<String>,
    /// The file, or a skill's folder; and the folder it must stay inside. Neither crosses to the page.
    #[serde(skip_serializing)]
    path: PathBuf,
    #[serde(skip_serializing)]
    root: PathBuf,
}

#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    pub key: String,
    /// "project"; "you" is what is used in every project; "loose" holds chats that belong to no folder.
    pub kind: &'static str,
    pub name: String,
    /// Where it is, as the person writes it (~/Work/shop): two folders can have one name.
    pub place: Option<String>,
    /// The folder was moved or deleted. Its chats and memory are still here.
    pub gone: bool,
    pub git_origin_url: Option<String>,
    pub updated_at: Option<String>,
    pub chats: Vec<String>,
    pub items: Vec<FolderItem>,
    /// Instruction files in folders inside a project, which are not brought over.
    pub inner: usize,
}

#[derive(Serialize)]
pub struct FolderFile {
    pub path: String,
    pub text: String,
}

/// A copy that Claude Code made of a project to work in belongs to that project.
fn project_of(cwd: &str) -> &str {
    let cwd = cwd.replace('\\', "/").find(WORKTREES).map_or(cwd, |at| &cwd[..at]);
    if is_top(cwd) { cwd } else { cwd.trim_end_matches(['/', '\\']) }
}

/// The folder's name as Claude Code writes it for the place where it keeps the chats and the memory.
fn claude_name(path: &str) -> String {
    path.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect()
}

fn size(path: &Path) -> u64 {
    std::fs::metadata(path).map_or(0, |m| m.len())
}

fn file_name(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

/// The things found for one folder. The same file reached by two names counts once.
struct Items<'a> {
    folder: &'a str,
    /// Whose things are being added now.
    account: Option<String>,
    seen: HashSet<PathBuf>,
    out: Vec<FolderItem>,
}

impl Items<'_> {
    fn add(&mut self, kind: &'static str, name: String, bytes: u64, path: PathBuf, root: &Path) {
        if bytes == 0 || !self.seen.insert(path.clone()) { return; }
        let key = format!("{}|{kind}|{}", self.folder, self.out.len());
        self.out.push(FolderItem { key, kind, name, bytes, account: self.account.clone(), path, root: root.to_path_buf() });
    }

    fn text(&mut self, kind: &'static str, root: &Path, file: &Path) {
        let (Ok(root), Ok(real)) = (root.canonicalize(), file.canonicalize()) else { return; };
        if !contained_file(&root, &real) || size(&real) > MAX_TEXT { return; }
        self.add(kind, file_name(file), size(&real), real, &root);
    }

    /// An instruction file and the files it points to, each only from inside this same folder and named by its place in it.
    fn instructions(&mut self, homes: &Homes, home: &Path, root: &Path, file: &Path) {
        self.text("instructions", root, file);
        let (Ok(root), Ok(first)) = (root.canonicalize(), file.canonicalize()) else { return; };
        // an account can keep its folder inside this one, and its files are its own
        let others: Vec<PathBuf> = homes.claudes().filter_map(|(r, _)| r.canonicalize().ok()).filter(|r| *r != root && r.starts_with(&root)).collect();
        let (mut now, mut room) = (vec![first], MOST);
        for _ in 0..HOPS {
            let mut next = Vec::new();
            for from in now {
                if !contained_file(&root, &from) || size(&from) > MAX_TEXT { continue; }
                let Ok(text) = std::fs::read_to_string(&from) else { continue; };
                for path in pointed(&text) {
                    // "~/" is the person's own folder, as Claude Code reads it
                    let at = match path.strip_prefix("~/") { Some(rest) => Some(home.join(rest)), None => from.parent().map(|dir| dir.join(&path)) };
                    let Some(real) = at.and_then(|at| at.canonicalize().ok()) else { continue; };
                    let Ok(place) = real.strip_prefix(&root) else { continue; };
                    let hidden = place.components().any(|c| { let c = c.as_os_str().to_string_lossy(); c.starts_with('.') && c != ".claude" });
                    if hidden || room == 0 || self.seen.contains(&real) || !contained_file(&root, &real) || size(&real) > MAX_TEXT || others.iter().any(|o| real.starts_with(o)) { continue; }
                    self.add("instructions", inside(place), size(&real), real.clone(), &root);
                    room -= 1;
                    next.push(real);
                }
            }
            now = next;
        }
    }

    fn skills(&mut self, root: &Path, dir: &Path) {
        let Ok(root) = root.canonicalize() else { return; };
        let Ok(entries) = std::fs::read_dir(dir) else { return; };
        let mut folders: Vec<PathBuf> = entries.flatten().filter_map(|e| e.path().canonicalize().ok()).filter(|p| p.starts_with(&root) && p.is_dir()).collect();
        folders.sort();
        for folder in folders {
            if !contained_file(&root, &folder.join("SKILL.md")) { continue; }
            let bytes = skill_files(&folder).iter().map(|f| size(f)).sum();
            self.add("skill", file_name(&folder), bytes, folder, &root);
        }
    }

    fn memory(&mut self, root: &Path, dir: &Path) {
        for file in contained_files(root, dir) {
            if file.extension().is_some_and(|e| e == "md") { self.text("memory", root, &file); }
        }
    }
}

/// The files of a skill that come along: its own, within a limit, and none that are hidden (a .env sits there more often than it should).
fn skill_files(folder: &Path) -> Vec<PathBuf> {
    let mut room = MAX_SKILL;
    contained_files(folder, folder)
        .into_iter()
        .filter(|f| f.strip_prefix(folder).is_ok_and(|r| r.components().all(|c| !c.as_os_str().to_string_lossy().starts_with('.'))))
        .take(MAX_SKILL_FILES)
        .filter(|f| {
            let fits = size(f) <= room;
            if fits { room -= size(f); }
            fits
        })
        .collect()
}

/// The folders Claude Code was used in, from its own list: chats are thrown away after a while, the instructions and the memory stay. Only the folder names are taken from that file.
fn known_folders(file: &Path) -> Vec<String> {
    if size(file) > MAX_SETTINGS { return Vec::new(); }
    let Some(all) = std::fs::read_to_string(file).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) else { return Vec::new(); };
    all.get("projects").and_then(Value::as_object).map(|p| p.keys().map(|folder| plain(folder)).collect()).unwrap_or_default()
}

fn yours(home: &Path, homes: &Homes) -> Folder {
    let mut items = Items { folder: "you", account: None, seen: HashSet::new(), out: Vec::new() };
    for (claude, account) in homes.claudes() {
        items.account = Some(account.to_string());
        items.instructions(homes, home, claude, &claude.join("CLAUDE.md"));
        items.skills(claude, &claude.join("skills"));
        // what was remembered while working in no project at all
        items.memory(claude, &claude.join("projects").join(claude_name(&home.to_string_lossy())).join("memory"));
    }
    items.account = None;
    if let Some(codex) = &homes.codex { items.text("instructions", codex, &codex.join("AGENTS.md")); }
    Folder { key: "you".into(), kind: "you", items: items.out, ..Folder::default() }
}

fn project(cwd: &str, chats: &[&SessionSource], home: &Path, homes: &Homes) -> Folder {
    let path = Path::new(cwd);
    let key = format!("folder:{cwd}");
    let mut items = Items { folder: &key, account: None, seen: HashSet::new(), out: Vec::new() };
    for name in ["CLAUDE.md", ".claude/CLAUDE.md", "CLAUDE.local.md", "AGENTS.md"] { items.instructions(homes, home, path, &path.join(name)); }
    items.skills(path, &path.join(".claude/skills"));
    for (claude, account) in homes.claudes() {
        items.account = Some(account.to_string());
        // the memory sits beside the chats, so it is found for a folder that is gone too
        let mut places: Vec<PathBuf> = chats.iter().filter(|s| s.provider == "claude").filter_map(|s| Path::new(&s.transcript_path).parent().map(Path::to_path_buf)).filter(|p| p.starts_with(claude)).collect();
        places.push(claude.join("projects").join(claude_name(cwd)));
        places.sort();
        places.dedup();
        for place in places { items.memory(claude, &place.join("memory")); }
    }
    let newest = chats.iter().filter_map(|s| s.updated_at.as_ref()?.parse::<u64>().ok()).max();
    Folder {
        kind: "project",
        name: file_name(path),
        place: Some(from_home(cwd, &home.to_string_lossy())),
        gone: !path.is_dir(),
        git_origin_url: chats.iter().find_map(|s| s.git_origin_url.clone()),
        updated_at: newest.map(|n| n.to_string()),
        chats: chats.iter().map(|s| s.session_key.clone()).collect(),
        items: items.out,
        inner: 0,
        key,
    }
}

/// What is used everywhere first, then the folders with the newest chat on top, then the chats without a folder. Nothing empty is listed.
pub fn folders(home: &Path, homes: &Homes, chats: &[SessionSource]) -> Vec<Folder> {
    let home = PathBuf::from(plain(&home.canonicalize().unwrap_or_else(|_| home.to_path_buf()).to_string_lossy()));
    let nowhere = |cwd: &str| is_top(cwd) || Path::new(cwd) == home;
    let mut by: BTreeMap<String, Vec<&SessionSource>> = BTreeMap::new();
    let mut loose = Vec::new();
    for chat in chats {
        match chat.cwd.as_deref().map(project_of).filter(|cwd| !nowhere(cwd)) {
            Some(cwd) => by.entry(cwd.to_string()).or_default().push(chat),
            None => loose.push(chat.session_key.clone()),
        }
    }
    // a further account keeps its list inside its own folder
    let lists = std::iter::once(home.join(".claude.json")).chain(homes.claudes().map(|(root, _)| root.join(".claude.json")));
    for cwd in lists.flat_map(|list| known_folders(&list)) {
        let cwd = project_of(&cwd);
        if !nowhere(cwd) && !homes.in_account(cwd) { by.entry(cwd.to_string()).or_default(); }
    }
    let mut projects: Vec<Folder> = by.iter().map(|(cwd, chats)| project(cwd, chats, &home, homes)).collect();
    let taken: HashSet<PathBuf> = projects.iter().flat_map(|f| f.items.iter().map(|i| i.path.clone())).collect();
    let own: HashSet<PathBuf> = by.iter().filter(|(_, chats)| !chats.is_empty()).filter_map(|(cwd, _)| Path::new(cwd).canonicalize().ok()).collect();
    for (folder, cwd) in projects.iter_mut().zip(by.keys()) { folder.inner = inner_instructions(Path::new(cwd), &taken, &own); }
    projects.sort_by_key(|f| std::cmp::Reverse(f.updated_at.as_ref().and_then(|at| at.parse::<u64>().ok())));
    let loose = Folder { key: "loose".into(), kind: "loose", chats: loose, ..Folder::default() };
    std::iter::once(yours(&home, homes)).chain(projects).chain(std::iter::once(loose)).filter(|f| !f.chats.is_empty() || !f.items.is_empty() || f.inner > 0).collect()
}

/// The text of one thing: one file, or a skill's files with their names inside the skill. Looked at again when it is read, because a file can become a shortcut in between.
pub fn read_item(item: &FolderItem) -> Result<Vec<FolderFile>, String> {
    let gone = || "This is not on the computer any more.".to_string();
    let files = if item.kind == "skill" { skill_files(&item.path) } else { vec![item.path.clone()] };
    let base = if item.kind == "skill" { item.path.as_path() } else { item.path.parent().ok_or_else(gone)? };
    let mut out = Vec::new();
    for file in files {
        let real = file.canonicalize().map_err(|_| gone())?;
        if real != file || !contained_file(&item.root, &real) { return Err(gone()); }
        if size(&real) > MAX_SKILL { continue; }
        let bytes = std::fs::read(&real).map_err(|_| "This could not be read.".to_string())?;
        // a picture beside a skill is passed over
        let Ok(text) = String::from_utf8(bytes) else { continue; };
        out.push(FolderFile { path: inside(real.strip_prefix(base).unwrap_or(&real)), text });
    }
    if out.is_empty() { Err(gone()) } else { Ok(out) }
}

/// What the last search found: only a key crosses from the page, never a path.
static FOUND: Mutex<Option<HashMap<String, FolderItem>>> = Mutex::new(None);

fn search() -> Vec<Folder> {
    let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) else { return Vec::new(); };
    let found = folders(Path::new(&home), &Homes::of_user(), &all_found());
    if let Ok(mut slot) = FOUND.lock() {
        *slot = Some(found.iter().flat_map(|f| f.items.iter().map(|i| (i.key.clone(), i.clone()))).collect());
    }
    found
}

#[tauri::command]
pub async fn discover_folders() -> Result<Vec<Folder>, String> {
    tauri::async_runtime::spawn_blocking(search).await.map_err(|_| "Looking for your folders stopped unexpectedly.".to_string())
}

#[tauri::command]
pub async fn read_folder_item(key: String) -> Result<Vec<FolderFile>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let item = FOUND.lock().ok().and_then(|f| f.as_ref()?.get(&key).cloned()).ok_or("This was not found on the computer.")?;
        read_item(&item)
    })
    .await
    .map_err(|_| "Reading stopped unexpectedly.".to_string())?
}
