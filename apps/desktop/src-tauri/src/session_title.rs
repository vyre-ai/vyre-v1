// The name of a Claude Code chat: the one the person gave it, else the one Claude made. Claude writes it as a line of its own, soon after the start and again near the end, so only both ends of a long chat are read.
use serde_json::Value;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

const END: u64 = 256 * 1024;

pub fn given_name(path: &Path) -> Option<String> {
    let mut file = File::open(path).ok()?;
    let size = file.metadata().ok()?.len();
    let (mut person, mut claude) = (None, None);
    for from in [0, size.saturating_sub(END).max(END)] {
        if from > 0 && from >= size { break; }
        let mut bytes = Vec::new();
        file.seek(SeekFrom::Start(from)).ok()?;
        (&mut file).take(END).read_to_end(&mut bytes).ok()?;
        for line in String::from_utf8_lossy(&bytes).lines().filter(|l| l.contains("-title\"")) {
            let Ok(v) = serde_json::from_str::<Value>(line) else { continue; };
            let text = |key: &str| v.get(key).and_then(Value::as_str).filter(|t| !t.trim().is_empty()).map(ToOwned::to_owned);
            // the last one counts, and an empty one takes the name away again
            match v.get("type").and_then(Value::as_str) {
                Some("custom-title") => person = text("customTitle"),
                Some("ai-title") => claude = text("aiTitle"),
                _ => {}
            }
        }
    }
    person.or(claude)
}
