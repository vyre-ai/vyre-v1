// The repository a chat was working in: its top folder and its remote address, never with a password in it. Bounded, so a slow disk cannot hold the finder up.
use crate::session_place::plain;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::time::{Duration, Instant};

const MAX_REPO_PROBES: usize = 128;
const REPO_DISCOVERY_BUDGET: Duration = Duration::from_secs(5);

pub struct RepoProbeCache {
    values: HashMap<String, Option<(String, Option<String>)>>,
    remaining: usize,
    deadline: Instant,
}

impl RepoProbeCache {
    pub fn new() -> Self {
        Self { values: HashMap::new(), remaining: MAX_REPO_PROBES, deadline: Instant::now() + REPO_DISCOVERY_BUDGET }
    }

    pub fn resolve(&mut self, cwd: &str) -> Option<(String, Option<String>)> {
        if let Some(found) = self.values.get(cwd) { return found.clone(); }
        if self.remaining == 0 || Instant::now() >= self.deadline { return None; }
        self.remaining -= 1;
        let found = local_repo_metadata_until(cwd, self.deadline);
        self.values.insert(cwd.to_string(), found.clone());
        found
    }
}

/// The project that `folder` is a second work copy of (git worktree), when the copy itself is `within` the places asked about. Read from the small file git leaves there, so it takes no room from the lookups above.
pub fn work_copy_of(folder: &str, within: impl Fn(&str) -> bool) -> Option<String> {
    let folder = Path::new(folder).canonicalize().ok()?;
    let top = folder.ancestors().take_while(|dir| within(&dir.to_string_lossy())).find(|dir| dir.join(".git").exists())?;
    let mark = top.join(".git");
    if !std::fs::metadata(&mark).is_ok_and(|m| m.is_file() && m.len() <= 8192) { return None; }
    let text = std::fs::read_to_string(mark).ok()?;
    let own = top.join(text.strip_prefix("gitdir:")?.trim()).canonicalize().ok()?;
    let copies = own.parent().filter(|dir| dir.ends_with("worktrees"))?;
    let main = copies.parent().filter(|dir| dir.ends_with(".git"))?.parent()?;
    Some(plain(&main.to_string_lossy()))
}

pub fn local_repo_metadata(cwd: &str) -> Option<(String, Option<String>)> {
    local_repo_metadata_until(cwd, Instant::now() + Duration::from_secs(2))
}

fn local_repo_metadata_until(cwd: &str, deadline: Instant) -> Option<(String, Option<String>)> {
    let cwd = PathBuf::from(cwd).canonicalize().ok().filter(|path| path.is_dir())?;
    let cwd = PathBuf::from(plain(&cwd.to_string_lossy()));
    let root = git_output(&cwd, &["rev-parse", "--show-toplevel"], deadline)?;
    if !root.status.success() { return None; }
    let root = String::from_utf8(root.stdout).ok()?.trim().to_string();
    if root.is_empty() { return None; }
    let remote = git_output(&cwd, &["config", "--get", "remote.origin.url"], deadline)
        .filter(|output| output.status.success()).and_then(|output| String::from_utf8(output.stdout).ok()).map(|value| value.trim().to_string()).filter(|value| !value.is_empty() && value.len() <= 2048);
    Some((plain(&root), safe_git_remote(remote)))
}

fn git_output(cwd: &Path, args: &[&str], budget_deadline: Instant) -> Option<Output> {
    let mut child = Command::new("git").arg("-C").arg(cwd).args(args).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
    let deadline = std::cmp::min(Instant::now() + Duration::from_secs(2), budget_deadline);
    loop {
        if child.try_wait().ok()?.is_some() { return child.wait_with_output().ok(); }
        if Instant::now() >= deadline { let _ = child.kill(); let _ = child.wait(); return None; }
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// Git URLs may embed a token or password as userinfo. Preserve the host/path mapping but never return that material to the page.
pub fn safe_git_remote(raw: Option<String>) -> Option<String> {
    raw.map(|value| {
        if value.starts_with("git@") { return value; }
        if let Some(scheme_end) = value.find("://") {
            let rest = &value[scheme_end + 3..];
            let authority_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
            let authority = &rest[..authority_end];
            if let Some(at) = authority.rfind('@') {
                return format!("{}://{}{}", &value[..scheme_end], &authority[at + 1..], &rest[authority_end..]);
            }
            return value;
        }
        if let Some(at) = value.find('@') {
            if value[at + 1..].contains(':') { return value[at + 1..].to_string(); }
        }
        value
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn git_remote_never_carries_userinfo_into_session_metadata() {
        assert_eq!(safe_git_remote(Some("https://token:secret@example.com/acme/vyre.git".to_string())), Some("https://example.com/acme/vyre.git".to_string()));
        assert_eq!(safe_git_remote(Some("git@github.com:acme/vyre.git".to_string())), Some("git@github.com:acme/vyre.git".to_string()));
        assert_eq!(safe_git_remote(Some("https://github.com/acme/vyre.git".to_string())), Some("https://github.com/acme/vyre.git".to_string()));
    }

    #[test]
    fn repository_discovery_stops_when_its_shared_probe_budget_is_spent() {
        let mut repos = RepoProbeCache { values: HashMap::new(), remaining: 0, deadline: Instant::now() + Duration::from_secs(1) };
        assert_eq!(repos.resolve("/"), None);
        assert!(repos.values.is_empty(), "an exhausted store never starts another filesystem or Git probe");
    }

    #[test]
    fn a_folder_inside_a_checkout_resolves_to_the_checkout_without_the_password_in_its_remote() {
        let fixture = std::env::temp_dir().join(format!("vyre-repo-fixture-{}", std::process::id()));
        let repo = fixture.join("app");
        std::fs::create_dir_all(repo.join("packages")).unwrap();
        assert!(Command::new("git").arg("init").arg(&repo).output().unwrap().status.success());
        assert!(Command::new("git").arg("-C").arg(&repo).args(["remote", "add", "origin", "https://token:secret@example.com/acme/vyre.git"]).output().unwrap().status.success());
        let (root, remote) = local_repo_metadata(repo.join("packages").to_str().unwrap()).unwrap();
        assert_eq!(PathBuf::from(root).canonicalize().unwrap(), repo.canonicalize().unwrap());
        assert_eq!(remote.as_deref(), Some("https://example.com/acme/vyre.git"));
        std::fs::remove_dir_all(fixture).unwrap();
    }
}
