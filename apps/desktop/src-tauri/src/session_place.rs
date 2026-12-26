// How a folder is written. Windows has several ways for one folder: an app writes C:\Work, git writes C:/Work, and the system itself writes \\?\C:\Work. Here each becomes the first one, so one folder is one project.
// It goes by how the path looks, not by the system it runs on, so every computer can test it. A path of a Mac or of Linux stays as it is.
use std::path::Path;

/// A path that begins with a drive (C:\ or C:/).
fn on_drive(path: &str) -> bool {
    matches!(path.as_bytes(), [drive, b':', b'\\' | b'/', ..] if drive.is_ascii_alphabetic())
}

/// The folder in the one way it is written here.
pub fn plain(path: &str) -> String {
    let long = [r"\\?\", "//?/"].iter().find_map(|mark| path.strip_prefix(mark));
    if let Some(share) = long.and_then(|rest| rest.strip_prefix(r"UNC\").or_else(|| rest.strip_prefix("UNC/"))) {
        return format!(r"\\{}", share.replace('/', r"\"));
    }
    let short = long.unwrap_or(path);
    if !on_drive(short) { return path.to_string(); }
    let short = short.replace('/', r"\");
    format!("{}{}", short[..1].to_ascii_uppercase(), &short[1..])
}

/// The top of a disk is nobody's project.
pub fn is_top(path: &str) -> bool {
    path == "/" || (on_drive(path) && path.len() == 3)
}

/// A folder as the person writes it (~/Work/shop). Both are plain; what is not in the home folder stays whole.
pub fn from_home(folder: &str, home: &str) -> String {
    let windows = on_drive(folder) || folder.starts_with(r"\\");
    let line = if windows { '\\' } else { '/' };
    match folder.strip_prefix(home.trim_end_matches(line)).and_then(|rest| rest.strip_prefix(line)) {
        Some(rest) if windows => format!("~/{}", rest.replace('\\', "/")),
        Some(rest) => format!("~/{rest}"),
        None => folder.to_string(),
    }
}

/// A place inside a folder, with / between its parts on every system.
pub fn inside(place: &Path) -> String {
    place.components().map(|part| part.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_way_windows_writes_a_folder_is_one_folder() {
        for way in [r"C:\Users\kim\Work", "C:/Users/kim/Work", r"c:\Users\kim\Work", r"\\?\C:\Users\kim\Work", "//?/C:/Users/kim/Work"] {
            assert_eq!(plain(way), r"C:\Users\kim\Work", "{way}");
        }
        assert_eq!(plain(r"\\?\UNC\office\files\shop"), r"\\office\files\shop");
    }

    #[test]
    fn a_folder_of_a_mac_stays_as_it_is() {
        for path in ["/Users/kim/Work", r"/Users/kim/odd\name", "/", "", "C:", "é:/x"] { assert_eq!(plain(path), path); }
        assert_eq!(from_home(r"/Users/kim/odd\name", "/Users/kim"), r"~/odd\name");
    }

    #[test]
    fn a_place_is_written_from_the_home_folder() {
        assert_eq!(from_home(r"C:\Users\kim\Work\shop", r"C:\Users\kim"), "~/Work/shop");
        assert_eq!(from_home("/Users/kim/Work/shop", "/Users/kim"), "~/Work/shop");
        assert_eq!(from_home(r"C:\Users\kimberly\Work", r"C:\Users\kim"), r"C:\Users\kimberly\Work", "somebody else's home");
        assert_eq!(from_home(r"D:\shop", r"C:\Users\kim"), r"D:\shop");
    }

    #[test]
    fn the_top_of_a_disk_is_no_project() {
        assert_eq!(["/", r"C:\", "/Work", r"C:\Work"].map(is_top), [true, true, false, false]);
    }
}
