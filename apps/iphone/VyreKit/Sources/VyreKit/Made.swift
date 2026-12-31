import Foundation

/// A file or a page an agent made and put into its message.
public struct Made: Equatable, Identifiable, Sendable {
  public var id: String
  public var title: String
}

extension Part {
  /// Nil for everything else, and for a file this person may not open.
  public var made: Made? {
    guard let data else { return nil }
    if type == "artifact" { return data["artifactId"].text.isEmpty ? nil : Made(id: data["artifactId"].text, title: data["title"].text) }
    let target = data["target"]
    guard type == "link_card", ["file", "doc", "document"].contains(target["type"].text), !target["id"].text.isEmpty,
      data["reach"].text != "none", data["icon"].text != "approval"
    else { return nil }
    return Made(id: target["id"].text, title: data["title"].text)
  }

  /// What was done, in one quiet line. Nil where the chat shows it in another way.
  public var line: String? {
    guard made == nil, let (plain, before, field) = Self.lines[type] else { return nil }
    let name = data?[field].text.split(whereSeparator: \.isWhitespace).joined(separator: " ") ?? ""
    return name.isEmpty ? plain : before.isEmpty ? name : "\(before) \(name)"
  }

  private static let lines: [String: (String, String, String)] = [
    "access_request": ("Asked for access", "Asked for access to", "resourceTitle"),
    "browser_screenshot": ("Took a picture of the browser", "Took a picture of the browser:", "caption"),
    "changeset": ("Changed files", "Changed files in", "folderName"),
    "checklist": ("Made a checklist", "Checklist:", "title"),
    "chrome_step": ("Used your Chrome", "Used your Chrome on", "site"),
    "crew_result": ("A helper finished", "A helper finished", "title"),
    "deploy": ("Published a site", "Published", "url"),
    "diff": ("Changed files", "", ""),
    "diff_card": ("Proposed a change", "Proposed a change:", "title"),
    "doc_excerpt": ("Part of a document", "Part of", "title"),
    "file": ("A file", "File:", "name"),
    "form_fields": ("Filled in fields", "Fields:", "title"),
    "helper": ("Started a helper", "Started a helper:", "title"),
    "limit_card": ("Reached a spending limit", "", ""),
    "link_card": ("A link", "Link:", "title"),
    "memory_saved": ("Remembered something", "Remembered:", "text"),
    "model_switch": ("Used another AI model for this step", "", ""),
    "mount": ("Connected a folder", "Connected the folder", "name"),
    "progress_card": ("Working", "Working on", "title"),
    "pull_request": ("Asked for a code review", "Asked for a code review:", "title"),
    "record_card": ("A record", "Record:", "title"),
    "result_card": ("A result", "Result:", "title"),
    "screenshot": ("Took a picture of the screen", "Took a picture of the screen:", "caption"),
    "secret_input": ("Needs a key", "Needs a key:", "name"),
    "tab_opened": ("Opened a tab", "Opened", "title"),
    "table": ("A table", "Table:", "title"),
    "terminal": ("Ran commands", "Ran commands on", "hostTitle"),
    "vault_request": ("Needs a key", "Needs a key:", "name"),
    "vault_used": ("Used a key", "Used the key", "handle"),
  ]
}

extension Message {
  /// The files of a message, sent with it or made for it, each once.
  public var files: [Made] {
    let made = (blocks ?? []).compactMap(\.made)
    let sent = (attachments ?? []).filter { id in !made.contains { $0.id == id } }.map { Made(id: $0, title: "") }
    var seen = Set<String>()
    return (sent + made).filter { seen.insert($0.id).inserted }
  }
}
