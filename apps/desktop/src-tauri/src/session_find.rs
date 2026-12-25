// Finds the person's own chats of every AI app on this computer: Claude Code and Codex here, Cowork, Grok and OpenCode in session_more.rs. Read only, and nothing leaves the computer.
// Chats that agents had with each other are left out, and so are chats nobody typed into. Before the person presses, the page may ask only which apps are here (session_apps).
use crate::session_files::{contained_files, for_each_line, leads_out, unreadable};
use crate::session_more;
use crate::session_repo::{safe_git_remote, RepoProbeCache};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// How much of a transcript is looked through for its name and folder.
const HEAD_BYTES: u64 = 4 * 1024 * 1024;
/// Long enough that the page can cut a password out before it shortens the name.
const TITLE_CHARS: usize = 400;

/// Where each app keeps its chats. The page never names a path: these are fixed under the person's home.
pub struct Homes {
    pub claude: Option<PathBuf>,
    pub claude_desktop: Option<PathBuf>,
    pub codex: Option<PathBuf>,
    pub grok: Option<PathBuf>,
    pub opencode: Option<PathBuf>,
}

impl Homes {
    pub fn under(home: &Path) -> Self {
        let dir = |p: &str| home.join(p).canonicalize().ok().filter(|p| p.is_dir());
        Self {
            claude: dir(".claude"),
            claude_desktop: dir("Library/Application Support/Claude"),
            codex: dir(".codex"),
            grok: dir(".grok"),
            opencode: dir(".local/share/opencode"),
        }
    }

    pub fn of_user() -> Self {
        let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"));
        match home {
            Some(home) => Self::under(Path::new(&home)),
            None => Self { claude: None, claude_desktop: None, codex: None, grok: None, opencode: None },
        }
    }

    /// The folder a provider's transcripts must stay inside.
    pub fn root(&self, provider: &str) -> Option<&PathBuf> {
        match provider {
            "claude" => self.claude.as_ref(),
            "cowork" => self.claude_desktop.as_ref(),
            "codex" => self.codex.as_ref(),
            "grok" => self.grok.as_ref(),
            "opencode" => self.opencode.as_ref(),
            _ => None,
        }
    }
}

/// Provider metadata returned behind an opaque session key. The native transcript path is never serialized to the renderer.
#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SessionSource {
    pub provider: String,
    pub session_id: String,
    pub session_key: String,
    pub project_key: String,
    #[serde(skip_serializing)]
    pub transcript_path: String,
    pub cwd: Option<String>,
    /// The app's own name for the chat, else the first thing the person asked. Not yet cleaned: the page cuts secrets, then shortens.
    pub title: Option<String>,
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
        ("claude", has(&homes.claude, "projects")),
        ("cowork", has(&homes.claude_desktop, "local-agent-mode-sessions")),
        ("codex", has(&homes.codex, "sessions")),
        ("opencode", has(&homes.opencode, "opencode.db")),
        ("grok", has(&homes.grok, "sessions")),
    ]
    .into_iter()
    .filter_map(|(name, here)| here.then_some(name))
    .collect()
}

/// The apps whose chats are here but can not be read, so that the page can say so.
pub fn blocked(homes: &Homes) -> Vec<&'static str> {
    let folder = |root: &Option<PathBuf>, path: &str| root.as_ref().is_some_and(|r| unreadable(&r.join(path)) || leads_out(r, &r.join(path)));
    let database = homes.opencode.as_ref().map(|r| r.join("opencode.db"));
    [
        ("claude", folder(&homes.claude, "projects")),
        ("cowork", folder(&homes.claude_desktop, "local-agent-mode-sessions")),
        ("codex", folder(&homes.codex, "sessions") || folder(&homes.codex, "archived_sessions")),
        ("opencode", database.is_some_and(|db| db.exists() && std::fs::File::open(db).is_err())),
        ("grok", folder(&homes.grok, "sessions")),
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
    for source in &mut out {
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
            let Some(title) = s.title.as_ref().filter(|t| t.chars().count() > 24) else { return true; };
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

/// Name and folder of a Claude-format transcript; None when an agent wrote it, or nobody typed in it.
pub fn claude_facts(path: &Path) -> Option<(String, Option<String>)> {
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
    Some((summary.unwrap_or(first), cwd))
}

fn claude(homes: &Homes) -> Vec<SessionSource> {
    let Some(root) = homes.claude.as_ref() else { return Vec::new(); };
    let mut out = Vec::new();
    for area in ["projects", "projects-archive"] {
        let base = root.join(area);
        for file in contained_files(root, &base) {
            if file.strip_prefix(&base).map_or(true, |r| r.components().count() != 2) { continue; }
            let Some(name) = file.file_name().and_then(|n| n.to_str()) else { continue; };
            if name.starts_with("agent-") { continue; }
            let Some(id) = uuid_of(name) else { continue; };
            let Some((title, cwd)) = claude_facts(&file) else { continue; };
            out.push(SessionSource { title: Some(title), cwd, updated_at: millis(&file), ..SessionSource::new("claude", &id, &file) });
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
