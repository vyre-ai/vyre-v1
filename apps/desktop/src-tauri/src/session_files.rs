// Reading other AI apps' files, safely: only files inside that app's own folder (a shortcut that leads out is not followed), line by line, with a limit on each line and on the whole file.
use std::fs;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};

const MAX_LINE: u64 = 16 * 1024 * 1024;
/// A packed file can unpack to far more than it takes on the disk, so what comes out of one is limited. A plain file is read to its end.
const MAX_UNPACKED: u64 = 512 * 1024 * 1024;

/// Every file under `start` that really lives under `root`.
pub fn contained_files(root: &Path, start: &Path) -> Vec<PathBuf> {
    let Ok(base) = root.canonicalize() else { return Vec::new(); };
    let Ok(start) = start.canonicalize() else { return Vec::new(); };
    if !start.starts_with(&base) { return Vec::new(); }
    let mut out = Vec::new();
    let mut walk = vec![start];
    while let Some(dir) = walk.pop() {
        let Ok(entries) = fs::read_dir(dir) else { continue; };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else { continue; };
            if kind.is_symlink() { continue; }
            if kind.is_dir() { walk.push(entry.path()); }
            else if kind.is_file() {
                if let Ok(real) = entry.path().canonicalize() { if real.starts_with(&base) { out.push(real); } }
            }
        }
    }
    out.sort();
    out
}

/// True when `start` is there but is a shortcut to somewhere outside `root`, which is not followed.
pub fn leads_out(root: &Path, start: &Path) -> bool {
    let (Ok(base), Ok(real)) = (root.canonicalize(), start.canonicalize()) else { return false; };
    !real.starts_with(base)
}

pub fn contained_file(root: &Path, candidate: &Path) -> bool {
    let Ok(real) = candidate.canonicalize() else { return false; };
    real.is_file() && real.starts_with(root)
}

/// True when a folder that is there, or one inside it, can not be listed. A folder that is not there is not a failure.
pub fn unreadable(start: &Path) -> bool {
    let mut walk = vec![start.to_path_buf()];
    while let Some(dir) = walk.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(_) => return true,
        };
        for entry in entries.flatten() {
            if entry.file_type().is_ok_and(|kind| kind.is_dir()) { walk.push(entry.path()); }
        }
    }
    false
}

/// A transcript's text, unpacked as it is read, and the most that is read of it. A packed file that asks for more than 100 MB of memory is refused by the unpacker.
fn open(path: &Path) -> Result<(Box<dyn BufRead>, u64), String> {
    let file = fs::File::open(path).map_err(|_| "The transcript is unavailable.")?;
    match path.extension().and_then(|e| e.to_str()) {
        Some("zst") => {
            let unpacked = ruzstd::StreamingDecoder::new(file).map_err(|_| "Cannot unpack the transcript.")?;
            Ok((Box::new(BufReader::new(unpacked.take(MAX_UNPACKED))), MAX_UNPACKED))
        }
        Some("gz") => Ok((Box::new(BufReader::new(flate2::read::GzDecoder::new(file).take(MAX_UNPACKED))), MAX_UNPACKED)),
        _ => Ok((Box::new(BufReader::new(file)), u64::MAX)),
    }
}

/// A part of a file that was not read.
pub enum Passed {
    /// One line, too long to hold in memory.
    LongLine,
    /// Everything after the limit of a packed file.
    Rest,
}

/// Calls `each` for every line until it says stop or `budget` bytes were read. A line that is too long or not text is passed over.
pub fn for_each_line(path: &Path, budget: u64, mut each: impl FnMut(&str) -> bool) -> Result<(), String> {
    for_each_part(path, budget, |part| part.map_or(true, &mut each))
}

/// The same, and `each` is also told of what was passed over.
pub fn for_each_part(path: &Path, budget: u64, mut each: impl FnMut(Result<&str, Passed>) -> bool) -> Result<(), String> {
    let (mut reader, most) = open(path)?;
    let mut read = 0_u64;
    let mut line = Vec::new();
    while read < budget {
        line.clear();
        let got = (&mut reader).take(MAX_LINE).read_until(b'\n', &mut line).map_err(|_| "Cannot read the transcript.")?;
        if got == 0 {
            if read >= most { each(Err(Passed::Rest)); }
            break;
        }
        read += got as u64;
        if got as u64 == MAX_LINE && line.last() != Some(&b'\n') {
            // the rest of an over-long line is thrown away
            loop {
                line.clear();
                let more = (&mut reader).take(MAX_LINE).read_until(b'\n', &mut line).map_err(|_| "Cannot read the transcript.")?;
                read += more as u64;
                if more == 0 || line.last() == Some(&b'\n') { break; }
            }
            if !each(Err(Passed::LongLine)) { break; }
            continue;
        }
        if let Ok(text) = std::str::from_utf8(&line) {
            if !each(Ok(text.trim_end())) { break; }
        }
    }
    Ok(())
}
