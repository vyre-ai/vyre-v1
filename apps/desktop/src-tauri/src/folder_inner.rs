// Counts the instruction files in folders inside a project. They are not brought over yet, so only the number reaches the page and the person is told. Nothing is read.
use std::collections::{HashSet, VecDeque};
use std::path::{Path, PathBuf};

const NAMES: [&str; 3] = ["CLAUDE.md", "CLAUDE.local.md", "AGENTS.md"];
/// Folders that hold what was downloaded or built, not what the person wrote.
const OTHERS: [&str; 5] = ["node_modules", "target", "vendor", "dist", "build"];
/// A big code folder is not looked through to its end.
const DEPTH: usize = 6;
const LOOKS: usize = 5000;

/// `taken` are the files that already come along, under this project or another. A folder in `own` has chats of its own, so it counts for itself. Shortcuts are not followed.
pub fn inner_instructions(root: &Path, taken: &HashSet<PathBuf>, own: &HashSet<PathBuf>) -> usize {
    let Ok(root) = root.canonicalize() else { return 0; };
    let (mut next, mut looks, mut count) = (VecDeque::from([(root, 0)]), LOOKS, 0);
    while let Some((dir, depth)) = next.pop_front() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue; };
        for entry in entries.flatten() {
            if looks == 0 { return count; }
            looks -= 1;
            let (Ok(kind), name) = (entry.file_type(), entry.file_name()) else { continue; };
            let name = name.to_string_lossy();
            if kind.is_dir() {
                if depth < DEPTH && !name.starts_with('.') && !OTHERS.contains(&name.as_ref()) && !own.contains(&entry.path()) { next.push_back((entry.path(), depth + 1)); }
            } else if depth > 0 && kind.is_file() && NAMES.contains(&name.as_ref()) && !taken.contains(&entry.path()) && entry.metadata().is_ok_and(|m| m.len() > 0) {
                count += 1;
            }
        }
    }
    count
}
