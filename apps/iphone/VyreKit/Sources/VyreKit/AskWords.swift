import Foundation

/// The computer's words for a waiting request (ui/src/v2/room/ask-title.ts), so both say the same.
public enum AskWords {
  /// "Juno wants to send it." is asked as "Let Juno send it?". Any other line stays as written.
  public static func question(_ line: String) -> String {
    guard let parts = line.wholeMatch(of: /(?s)(.+?) wants to (.+?)[.?]?/) else { return line }
    return "Let \(parts.1) \(parts.2)?"
  }

  /// What the yes button says: the verb of what the agent wants to do. Nil where the sentence has none.
  public static func verb(_ line: String) -> String? {
    guard let found = line.firstMatch(of: /\ wants to ([a-z]+)/), found.1 != "do" else { return nil }
    let after = line[found.range.upperBound...].first
    if let after, after.isLetter || after.isNumber || after == "_" { return nil }
    return found.1.prefix(1).uppercased() + String(found.1.dropFirst())
  }
}
