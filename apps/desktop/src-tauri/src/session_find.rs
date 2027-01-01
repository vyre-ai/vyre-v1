// Finds the person's own chats of every AI app on this computer: Claude Code and Codex here, Cowork, Grok and OpenCode in session_more.rs. Read only, and nothing leaves the computer.
// Chats that agents had with each other are left out, and so are chats nobody typed into. Before the person presses, the page may ask only which apps are here (session_apps).
use crate::session_files::{contained_files, for_each_line, leads_out, unreadable};
use crate::session_more;
use crate::session_new;
use crate::session_place::{from_home, plain};
use crate::session_repo::{safe_git_remote, work_copy_of, RepoProbeCache};
use crate::session_title::given_name;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// How much of a transcript is looked through for its name and folder.
const HEAD_BYTES: u64 = 4 * 1024 * 1024;
/// Long enough that the page can cut a password out before it shortens the name.
const TITLE_CHARS: usize = 400;

/// Never looked into for a second account: the Mac would ask the person for permission, and what is in the bin was thrown away.
const PRIVATE: [&str; 9] = ["Desktop", "Documents", "Downloads", "Library", "Movies", "Music", "Pictures", "Public", ".Trash"];

/// Where each app keeps its chats. The page never names a path: these are found under the person's home.
pub struct Homes {
    pub claude: Option<PathBuf>,
    /// Folders of further Claude accounts, and how the person writes them (~/.claude-work).
    pub claude_more: Vec<(PathBuf, String)>,
    pub claude_desktop: Option<PathBuf>,
    pub codex: Option<PathBuf>,
    pub grok: Option<PathBuf>,
    pub opencode: Option<PathBuf>,
    pub pi: Option<PathBuf>,
    pub hermes: Option<PathBuf>,
}

impl Homes {
    pub fn under(home: &Path) -> Self {
        let dir = |p: &str| home.join(p).canonicalize().ok().filter(|p| p.is_dir());
        let claude = dir(".claude");
        Self {
            claude_more: more_claudes(home, claude.as_deref()),
            claude,
            claude_desktop: dir("Library/Application Support/Claude"),
            codex: dir(".codex"),
            grok: dir(".grok"),
            opencode: dir(".local/share/opencode"),
            pi: dir(".pi/agent"),
            hermes: dir(".hermes"),
        }
    }

    pub fn of_user() -> Self {
        let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"));
        match home {
            Some(home) => Self::under(Path::new(&home)),
            None => Self { claude: None, claude_more: Vec::new(), claude_desktop: None, codex: None, grok: None, opencode: None, pi: None, hermes: None },
        }
    }

    /// Every Claude folder and how the person writes it, the usual one first.
    pub fn claudes(&self) -> impl Iterator<Item = (&PathBuf, &str)> {
        self.claude.iter().map(|root| (root, "~/.claude")).chain(self.claude_more.iter().map(|(root, name)| (root, name.as_str())))
    }

    /// True for the folder of a Claude account and everything in it: that holds settings, and is nobody's project.
    pub fn in_account(&self, folder: &str) -> bool {
        let path = PathBuf::from(plain(folder));
        let real = path.canonicalize().unwrap_or_else(|_| path.clone());
        self.claudes().any(|(root, _)| path.starts_with(plain(&root.to_string_lossy())) || root.canonicalize().is_ok_and(|root| real.starts_with(root)))
    }

    /// The folder a provider's transcript must stay inside.
    pub fn root(&self, provider: &str, file: &Path) -> Option<&PathBuf> {
        match provider {
            "claude" => self.claudes().map(|(root, _)| root).find(|root| file.starts_with(root)),
            "cowork" => self.claude_desktop.as_ref(),
            "codex" => self.codex.as_ref(),
            "grok" => self.grok.as_ref(),
            "opencode" => self.opencode.as_ref(),
            "pi" => self.pi.as_ref(),
            "hermes" => self.hermes.as_ref(),
            _ => None,
        }
    }
}

/// Folders in the home folder or in ~/.config that hold Claude chats, whatever they are called. Shortcuts are not followed.
fn more_claudes(home: &Path, usual: Option<&Path>) -> Vec<(PathBuf, String)> {
    let Ok(real_home) = home.canonicalize() else { return Vec::new(); };
    let folders = |dir: &Path| -> Vec<PathBuf> {
        let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new(); };
        entries.flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_dir())).map(|e| e.path()).collect()
    };
    let has_chats = |root: &PathBuf| {
        folders(&root.join("projects")).iter().any(|project| {
            std::fs::read_dir(project).is_ok_and(|files| files.flatten().any(|f| f.file_name().to_str().and_then(chat_id).is_some()))
        })
    };
    let mut near = folders(&real_home);
    near.retain(|p| !p.file_name().and_then(|n| n.to_str()).is_some_and(|n| PRIVATE.contains(&n)));
    near.extend(folders(&real_home.join(".config")));
    near.sort();
    near.into_iter()
        .filter(|p| Some(p.as_path()) != usual && std::fs::symlink_metadata(p.join("projects")).is_ok_and(|m| m.is_dir()) && has_chats(p))
        .map(|p| { let name = from_home(&plain(&p.to_string_lossy()), &plain(&real_home.to_string_lossy())); (p, name) })
        .collect()
}

/// Provider metadata returned behind an opaque session key. The native transcript path is never serialized to the renderer.
#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SessionSource {
    pub provider: String,
    pub session_id: String,
    pub session_key: String,
    /// The folder of the Claude account it is from (~/.claude, ~/.claude-work); nothing for another app.
    pub account: Option<String>,
    pub project_key: String,
    #[serde(skip_serializing)]
    pub transcript_path: String,
    pub cwd: Option<String>,
    /// The app's own name for the chat, else the first thing the person asked. Not yet cleaned: the page cuts secrets, then shortens.
    pub title: Option<String>,
    /// The first thing the person typed, where the name can be another one: a copy in another app is known by it.
    #[serde(skip_serializing)]
    pub first: Option<String>,
    pub created_at: Option<String>,
    pub updated_at: Option<String>,
    pub git_branch: Option<String>,
    pub git_origin_url: Option<String>,
    /// True only after native code has resolved or rejected local repository identity.
    pub repository_metadata_authoritative: bool,
}

impl SessionSource {
    pub fn new(provider: &str, id: &str, path: &Path) -> Self {
        Self {
            provider: provider.to_string(),
            session_id: id.to_string(),
            session_key: format!("{provider}:{id}"),
            transcript_path: path.to_string_lossy().into_owned(),
            ..Self::default()
        }
    }
}

/// The apps that have chats here, by looking at which folders exist. Nothing is opened.
pub fn apps(homes: &Homes) -> Vec<&'static str> {
    let has = |root: &Option<PathBuf>, path: &str| root.as_ref().is_some_and(|r| r.join(path).exists());
    [
        ("claude", homes.claudes().any(|(root, _)| root.join("projects").exists())),
        ("cowork", has(&homes.claude_desktop, "local-agent-mode-sessions")),
        ("codex", has(&homes.codex, "sessions")),
        ("opencode", has(&homes.opencode, "opencode.db")),
        ("grok", has(&homes.grok, "sessions")),
        ("pi", has(&homes.pi, "sessions")),
        ("hermes", has(&homes.hermes, "state.db") || has(&homes.hermes, "profiles")),
    ]
    .into_iter()
    .filter_map(|(name, here)| here.then_some(name))
    .collect()
}

/// The apps whose chats are here but can not be read, so that the page can say so.
pub fn blocked(homes: &Homes) -> Vec<&'static str> {
    let shut = |root: &Path, path: &str| unreadable(&root.join(path)) || leads_out(root, &root.join(path));
    let folder = |root: &Option<PathBuf>, path: &str| root.as_ref().is_some_and(|r| shut(r, path));
    let database = homes.opencode.as_ref().map(|r| r.join("opencode.db"));
    [
        ("claude", homes.claudes().any(|(root, _)| shut(root, "projects"))),
        ("cowork", folder(&homes.claude_desktop, "local-agent-mode-sessions")),
        ("codex", folder(&homes.codex, "sessions") || folder(&homes.codex, "archived_sessions")),
        ("opencode", database.is_some_and(|db| db.exists() && std::fs::File::open(db).is_err())),
        ("grok", folder(&homes.grok, "sessions")),
        ("pi", folder(&homes.pi, "sessions")),
        ("hermes", homes.hermes.as_ref().map(|r| r.join("state.db")).is_some_and(|db| db.exists() && std::fs::File::open(db).is_err())),
    ]
    .into_iter()
    .filter_map(|(name, failed)| failed.then_some(name))
    .collect()
}

pub fn find(homes: &Homes, repos: &mut RepoProbeCache) -> Vec<SessionSource> {
    let mut out = claude(homes);
    out.extend(session_more::cowork(homes));
    out.extend(codex(homes));
    out.extend(session_more::opencode(homes));
    out.extend(session_more::grok(homes));
    out.extend(session_new::pi(homes));
    out.extend(session_new::hermes(homes));
    for source in &mut out {
        source.cwd = source.cwd.as_deref().map(plain);
        if source.cwd.as_deref().is_some_and(|cwd| homes.in_account(cwd)) {
            // a work copy that only sits there belongs to the project it was made from; anything else there is nobody's project
            source.cwd = source.cwd.as_deref().and_then(|cwd| work_copy_of(cwd, |dir| homes.in_account(dir))).filter(|main| !homes.in_account(main));
        }
        if let Some((root, remote)) = source.cwd.as_deref().and_then(|cwd| repos.resolve(cwd)) {
            source.cwd = Some(root);
            source.git_origin_url = remote.or(source.git_origin_url.take());
        } else {
            // a folder that is gone cannot make a Project from what was written down about it
            source.git_origin_url = None;
        }
        source.project_key = format!("{}:{}", source.provider, source.cwd.as_deref().unwrap_or("unknown"));
    }
    once_each(out)
}

/// One app can hold a copy of another app's chat: same first words, same folder. The app it began in keeps it (the order `find` lists them in).
fn once_each(all: Vec<SessionSource>) -> Vec<SessionSource> {
    let mut ids = HashMap::new();
    let mut first: HashMap<(String, String), String> = HashMap::new();
    all.into_iter()
        .filter(|s| ids.insert(s.session_key.clone(), ()).is_none())
        .filter(|s| {
            let Some(title) = s.first.as_ref().or(s.title.as_ref()).filter(|t| t.chars().count() > 24) else { return true; };
            let key = (s.cwd.clone().unwrap_or_default(), title.clone());
            *first.entry(key).or_insert_with(|| s.provider.clone()) == s.provider
        })
        .collect()
}

pub fn clip_title(raw: &str) -> Option<String> {
    let flat = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.is_empty() { return None; }
    Some(flat.chars().take(TITLE_CHARS).collect())
}

/// Text of a message content: a plain string, or the text blocks of a list.
pub fn content_text(content: &Value) -> String {
    match content {
        Value::String(text) => text.clone(),
        Value::Array(blocks) => blocks.iter().filter_map(|b| b.get("text").and_then(Value::as_str)).collect::<Vec<_>>().join(" "),
        _ => String::new(),
    }
}

/// What a person typed; injected context (tags, caveats, instruction files, a helper's summary) is not.
pub fn is_prompt(text: &str) -> bool {
    let t = text.trim_start();
    !t.is_empty() && !["<", "Caveat:", "# AGENTS.md", "[Request", "This session is being continued"].iter().any(|p| t.starts_with(p))
}

pub fn millis(path: &Path) -> Option<String> {
    let at = std::fs::metadata(path).and_then(|m| m.modified()).ok()?;
    at.duration_since(std::time::UNIX_EPOCH).ok().map(|d| d.as_millis().to_string())
}

/// The id at the end of a transcript's file name, when it is one.
fn uuid_of(name: &str) -> Option<String> {
    let stem = name.trim_end_matches(".gz").trim_end_matches(".zst").strip_suffix(".jsonl")?;
    let id = stem.get(stem.len().checked_sub(36)?..)?;
    let valid = id.chars().enumerate().all(|(i, c)| match i { 8 | 13 | 18 | 23 => c == '-', _ => c.is_ascii_hexdigit() });
    valid.then(|| id.to_ascii_lowercase())
}

/// The id of a chat the person had with Claude Code, from its file's name; a helper's file has none.
fn chat_id(name: &str) -> Option<String> {
    if name.starts_with("agent-") { None } else { uuid_of(name) }
}

/// Name, first words and folder of a Claude-format transcript; None when an agent wrote it, or nobody typed in it.
pub fn claude_facts(path: &Path) -> Option<(String, String, Option<String>)> {
    let (mut summary, mut first, mut cwd, mut agent) = (None, None, None, false);
    for_each_line(path, HEAD_BYTES, |line| {
        let Ok(v) = serde_json::from_str::<Value>(line) else { return true; };
        if v.get("entrypoint").and_then(Value::as_str).is_some_and(|e| e.starts_with("sdk")) || v.get("isSidechain").and_then(Value::as_bool) == Some(true) {
            agent = true;
            return false;
        }
        if cwd.is_none() {
            cwd = v.get("cwd").and_then(Value::as_str).filter(|c| !c.is_empty() && c.len() <= 4096).map(ToOwned::to_owned);
        }
        let kind = v.get("type").and_then(Value::as_str);
        if kind == Some("summary") && summary.is_none() {
            summary = v.get("summary").and_then(Value::as_str).and_then(clip_title);
        }
        if first.is_none() && kind == Some("user") && v.get("isMeta").and_then(Value::as_bool) != Some(true) {
            let text = v.pointer("/message/content").map(content_text).unwrap_or_default();
            if is_prompt(&text) { first = clip_title(&text); }
        }
        first.is_none() || cwd.is_none()
    })
    .ok()?;
    if agent { return None; }
    let first = first?;
    let given = given_name(path).as_deref().and_then(clip_title);
    Some((given.or(summary).unwrap_or_else(|| first.clone()), first, cwd))
}

fn claude(homes: &Homes) -> Vec<SessionSource> {
    homes.claudes().flat_map(|(root, account)| claude_in(root, account)).collect()
}

fn claude_in(root: &Path, account: &str) -> Vec<SessionSource> {
    let mut out = Vec::new();
    for area in ["projects", "projects-archive"] {
        let base = root.join(area);
        for file in contained_files(root, &base) {
            if file.strip_prefix(&base).map_or(true, |r| r.components().count() != 2) { continue; }
            let Some(name) = file.file_name().and_then(|n| n.to_str()) else { continue; };
            let Some(id) = chat_id(name) else { continue; };
            let Some((title, first, cwd)) = claude_facts(&file) else { continue; };
            out.push(SessionSource { title: Some(title), first: Some(first), cwd, account: Some(account.to_string()), updated_at: millis(&file), ..SessionSource::new("claude", &id, &file) });
        }
    }
    out
}

/// A Codex chat says who started it in its first line: a person's app is one word, an agent's is `exec`, `mcp` or a description of the agent.
fn codex_one(file: &Path, name: &str) -> Option<SessionSource> {
    let (mut id, mut cwd, mut branch, mut origin, mut title, mut agent) = (uuid_of(name), None, None, None, None, false);
    let mut opened = false;
    for_each_line(file, HEAD_BYTES, |line| {
        let Ok(v) = serde_json::from_str::<Value>(line) else { return true; };
        let p = v.get("payload").unwrap_or(&Value::Null);
        let text_of = |key: &str| p.get(key).and_then(Value::as_str).filter(|s| !s.is_empty() && s.len() <= 4096).map(ToOwned::to_owned);
        if v.get("type").and_then(Value::as_str) == Some("session_meta") {
            // a branched chat carries the old chat's opening line below its own
            if std::mem::replace(&mut opened, true) { return true; }
            if p.get("source").is_some_and(|s| !matches!(s.as_str(), Some(s) if s != "exec" && s != "mcp")) {
                agent = true;
                return false;
            }
            id = text_of("id").or_else(|| id.take());
            cwd = text_of("cwd");
            branch = p.pointer("/git/branch").and_then(Value::as_str).map(ToOwned::to_owned);
            origin = safe_git_remote(p.pointer("/git/repository_url").and_then(Value::as_str).map(ToOwned::to_owned));
            return true;
        }
        let said = match p.get("type").and_then(Value::as_str) {
            Some("user_message") => text_of("message"),
            Some("message") if p.get("role").and_then(Value::as_str) == Some("user") => p.get("content").map(content_text),
            _ => None,
        };
        title = said.filter(|t| is_prompt(t)).and_then(|t| clip_title(&t));
        title.is_none()
    })
    .ok()?;
    if agent { return None; }
    let id = id.filter(|i| i.len() <= 64 && i.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'))?;
    Some(SessionSource { title: Some(title?), cwd, git_branch: branch, git_origin_url: origin, updated_at: millis(file), ..SessionSource::new("codex", &id, file) })
}

fn codex(homes: &Homes) -> Vec<SessionSource> {
    let Some(root) = homes.codex.as_ref() else { return Vec::new(); };
    let mut out = Vec::new();
    for area in ["sessions", "archived_sessions"] {
        for file in contained_files(root, &root.join(area)) {
            let Some(name) = file.file_name().and_then(|n| n.to_str()) else { continue; };
            if name.starts_with("rollout-") { out.extend(codex_one(&file, name)); }
        }
    }
    out
}

/// What the last search found, so reading 300 chats does not search the computer 300 times.
static FOUND: Mutex<Option<HashMap<String, SessionSource>>> = Mutex::new(None);

fn search() -> Vec<SessionSource> {
    let sources = find(&Homes::of_user(), &mut RepoProbeCache::new());
    if let Ok(mut slot) = FOUND.lock() {
        *slot = Some(sources.iter().map(|s| (s.session_key.clone(), s.clone())).collect());
    }
    sources
}

/// A chat this computer's search offered: only its key crosses from the page, never a path.
pub fn offered(session_key: &str) -> Option<SessionSource> {
    if FOUND.lock().map_or(true, |f| f.is_none()) { search(); }
    FOUND.lock().ok()?.as_ref()?.get(session_key).cloned()
}

/// Every chat the last search offered, newest first; it searches when nobody did yet.
pub fn all_found() -> Vec<SessionSource> {
    if FOUND.lock().map_or(true, |f| f.is_none()) { search(); }
    let mut all: Vec<SessionSource> = FOUND.lock().ok().and_then(|f| Some(f.as_ref()?.values().cloned().collect())).unwrap_or_default();
    all.sort_by_key(|s| (std::cmp::Reverse(s.updated_at.as_ref().and_then(|at| at.parse::<u64>().ok())), s.session_key.clone()));
    all
}

#[tauri::command]
pub fn session_apps() -> Vec<&'static str> {
    apps(&Homes::of_user())
}

#[tauri::command]
pub async fn session_unreadable() -> Result<Vec<&'static str>, String> {
    tauri::async_runtime::spawn_blocking(|| blocked(&Homes::of_user())).await.map_err(|_| "Local session discovery stopped unexpectedly.".to_string())
}

#[tauri::command]
pub async fn discover_session_sources() -> Result<Vec<SessionSource>, String> {
    tauri::async_runtime::spawn_blocking(search).await.map_err(|_| "Local session discovery stopped unexpectedly.".to_string())
}

#[tauri::command]
pub async fn discover_codex_sessions() -> Result<Vec<SessionSource>, String> {
    tauri::async_runtime::spawn_blocking(|| codex(&Homes::of_user())).await.map_err(|_| "Local session discovery stopped unexpectedly.".to_string())
}
