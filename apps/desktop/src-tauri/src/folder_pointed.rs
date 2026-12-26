// The files an instruction file points to with @docs/style.md, as Claude Code reads them. What stands in code is an example and is not followed.

/// A file that is pointed to can point on, this many times.
pub const HOPS: usize = 5;
/// One instruction file brings at most this many others.
pub const MOST: usize = 20;

/// The paths a text points to, as they are written. Only pages of words: a program or a settings file is not an instruction.
pub fn pointed(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut block = false;
    for line in text.lines() {
        let start = line.trim_start();
        if start.starts_with("```") || start.starts_with("~~~") { block = !block; continue; }
        if block { continue; }
        // every second piece between ` signs is code; a space keeps the words around it apart
        let plain = line.split('`').step_by(2).collect::<Vec<_>>().join(" ");
        for word in plain.split_whitespace() {
            let Some(path) = word.strip_prefix('@') else { continue; };
            let path = path.split('#').next().unwrap_or_default().trim_end_matches(|c: char| ".,;:!?)]\"'*_".contains(c));
            let lower = path.to_lowercase();
            if [".md", ".markdown", ".txt"].iter().any(|end| lower.ends_with(end)) { out.push(path.to_string()); }
        }
    }
    out
}
