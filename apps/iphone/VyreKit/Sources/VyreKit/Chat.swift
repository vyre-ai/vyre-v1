import Foundation

/// One chat as it is shown: what is saved, what the person sent and is still on its way, and what agents are writing.
public struct Chat: Equatable, Sendable {
  public enum Row: Equatable, Identifiable, Sendable {
    case saved(Message)
    case unsent(Unsent)
    case writing(Turn)

    /// A sent message keeps its id when the server has it, so its row stays where it is.
    public var id: String {
      switch self {
      case .saved(let message): message.id
      case .unsent(let item): item.id
      case .writing(let turn): turn.messageId ?? "turn:" + turn.id
      }
    }
  }

  public let threadId: String
  public internal(set) var rows: [Row] = []
  /// There are older messages to ask for.
  public internal(set) var hasOlder = false
  /// False until the server has answered: what is shown was kept on the phone.
  public internal(set) var fresh = false

  static func rows(saved: [Message], unsent: [Unsent], turns: [Turn]) -> [Row] {
    let there = Set(saved.map(\.messageId))
    let unsent = unsent.filter { !there.contains($0.id) }
    let turns = turns.filter { $0.messageId.map { !there.contains($0) } ?? true }
    // an answer to a message that is still marked as on its way stands under it, every other one above what waits
    let waiting = Set(unsent.map(\.id))
    let (under, above) = (
      turns.filter { $0.triggerId.map(waiting.contains) ?? false }, turns.filter { !($0.triggerId.map(waiting.contains) ?? false) }
    )
    return saved.map(Row.saved) + above.map(Row.writing)
      + unsent.flatMap { item in [Row.unsent(item)] + under.filter { $0.triggerId == item.id }.map(Row.writing) }
  }
}

/// The saved messages of one chat that the phone has.
struct Saved: Codable, Equatable, Sendable {
  var messages: [Message] = []
  var hasOlder = false

  /// The newest page from the server. What it covers is replaced, so a deleted or changed message is right again. Older ones stay when the page joins them; with a gap between, they go.
  mutating func newest(_ page: MessagePage) {
    guard let first = page.messages.map(\.threadSeq).min() else {
      self = Saved()
      return
    }
    let older = messages.filter { $0.threadSeq < first }
    let joined = messages.contains { $0.threadSeq >= first } && page.hasMore
    messages = (joined ? older : []) + page.messages.sorted { $0.threadSeq < $1.threadSeq }
    if !(joined && !older.isEmpty) { hasOlder = page.hasMore }
  }

  mutating func older(_ page: MessagePage) {
    let have = Set(messages.map(\.messageId))
    messages = (page.messages.filter { !have.contains($0.messageId) } + messages).sorted { $0.threadSeq < $1.threadSeq }
    hasOlder = page.hasMore
  }

  /// What is kept on the phone: enough for the first look at the next start.
  var lastPage: Saved { messages.count <= 50 ? self : Saved(messages: Array(messages.suffix(50)), hasOlder: true) }

  mutating func react(_ messageId: String, _ reactions: [Reaction]) {
    if let at = messages.firstIndex(where: { $0.messageId == messageId }) { messages[at].reactions = reactions }
  }

  mutating func add(_ message: Message) {
    messages.removeAll { $0.messageId == message.messageId }
    messages.append(message)
    messages.sort { $0.threadSeq < $1.threadSeq }
  }
}
