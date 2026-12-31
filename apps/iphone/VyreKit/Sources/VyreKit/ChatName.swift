import Foundation

// One name for a chat, the same wherever it is shown, by the rule of the server's lib/chat-name.ts:
//   a chat with one person and no agent has that person's name;
//   any other chat has its title, and until it has one the names of who is in it.

extension String {
  fileprivate var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}

/// What the server calls a chat that has no title yet.
private let placeholders: Set<String> = ["", "New chat", "Chat", "Untitled"]

public func hasRealTitle(_ title: String?) -> Bool { title.map { !placeholders.contains($0.trimmed) } ?? false }

/// "Dex", "Dex and Alina", "Dex, Alina and Omar", "Dex, Alina, Omar and 2 more".
public func joinNames(_ names: [String]) -> String {
  let n = names.filter { !$0.isEmpty }
  switch n.count {
  case 0, 1: return n.first ?? ""
  case 2: return "\(n[0]) and \(n[1])"
  case 3: return "\(n[0]), \(n[1]) and \(n[2])"
  default: return "\(n[0]), \(n[1]), \(n[2]) and \(n.count - 3) more"
  }
}

/// The person a chat with one person and no agent is with. `people` are the others, never the one who looks.
public func directPerson(kind: String? = nil, agents: [String], people: [String]) -> String? {
  (kind == nil || kind == "chat") && agents.isEmpty && people.count == 1 ? people[0] : nil
}

/// Nil while a name it needs is not known yet.
public func chatName(title: String?, kind: String? = nil, agents: [String], people: [String], nameOf: (String) -> String?) -> String? {
  if let person = directPerson(kind: kind, agents: agents, people: people) { return nameOf(person) }
  if let title, hasRealTitle(title) { return title.trimmed }
  let all = agents + people
  let names = all.compactMap(nameOf)
  guard names.count == all.count else { return nil }
  let others = joinNames(names)
  return others.isEmpty ? "Chat" : others
}

extension ChatRow {
  /// Who else is in it. Some answers of the server name the one who asks as well.
  public func others(_ me: String) -> [String] { (people ?? []).filter { $0 != me } }

  public func person(_ me: String) -> String? { directPerson(kind: kind, agents: agents, people: others(me)) }

  public func name(_ me: String, nameOf: (String) -> String?) -> String? {
    chatName(title: title, kind: kind, agents: agents, people: others(me), nameOf: nameOf)
  }

  /// The server lists it, and nothing in the row says that somebody has written in it.
  func maybeEmpty(_ me: String) -> Bool {
    kind == "chat" && (preview ?? "").isEmpty && unread == 0 && !working && (!hasRealTitle(title) || person(me) != nil)
  }
}
