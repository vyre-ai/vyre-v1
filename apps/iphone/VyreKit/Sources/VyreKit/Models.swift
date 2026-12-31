import Foundation

// What the server sends, only what the app shows. A newer server may add kinds and fields: an unknown word stays a word, and one entry that cannot be read never hides the others.

/// A list that leaves out the entries it cannot read.
struct Readable<Item: Decodable>: Decodable {
  var items: [Item] = []
  private struct Skip: Decodable { init(from _: any Decoder) throws {} }

  init(from decoder: any Decoder) throws {
    var list = try decoder.unkeyedContainer()
    while !list.isAtEnd {
      if let item = try? list.decode(Item.self) { items.append(item) } else { _ = try list.decode(Skip.self) }
    }
  }
}

extension Readable: Sendable where Item: Sendable {}

public struct Party: Codable, Hashable, Sendable {
  public var kind: String
  public var id: String
  public init(kind: String, id: String) {
    self.kind = kind
    self.id = id
  }
}

/// One sign put on a message, and who put it there.
public struct Reaction: Codable, Equatable, Sendable {
  public var emoji: String
  public var by: [String]
}

public struct Message: Codable, Equatable, Identifiable, Sendable {
  public var messageId: String
  public var threadId: String
  /// The place in the chat, counted by the server.
  public var threadSeq: Int
  public var author: Party
  public var kind: String
  public var body: String
  public var createdAt: Double
  public var editedAt: Double?
  public var replyTo: String?
  public var attachments: [String]?
  public var reactions: [Reaction]?
  /// What the agent did for this answer.
  public var steps: [Step]?
  public var blocks: [Part]?
  public var id: String { messageId }
}

extension Message {
  /// One step or part that cannot be read never hides the message it is in.
  public init(from decoder: any Decoder) throws {
    let box = try decoder.container(keyedBy: CodingKeys.self)
    messageId = try box.decode(String.self, forKey: .messageId)
    threadId = try box.decode(String.self, forKey: .threadId)
    threadSeq = try box.decode(Int.self, forKey: .threadSeq)
    author = try box.decode(Party.self, forKey: .author)
    kind = try box.decode(String.self, forKey: .kind)
    body = try box.decode(String.self, forKey: .body)
    createdAt = try box.decode(Double.self, forKey: .createdAt)
    editedAt = try box.decodeIfPresent(Double.self, forKey: .editedAt)
    replyTo = try box.decodeIfPresent(String.self, forKey: .replyTo)
    attachments = try box.decodeIfPresent([String].self, forKey: .attachments)
    reactions = try box.decodeIfPresent([Reaction].self, forKey: .reactions)
    steps = (try? box.decodeIfPresent(Readable<Step>.self, forKey: .steps))?.items
    let all = (try? box.decodeIfPresent(Readable<Part>.self, forKey: .blocks))?.items ?? []
    blocks = all.filter { !Part.steps.contains($0.type) }
  }
}

public struct ChatRow: Codable, Equatable, Identifiable, Sendable {
  public var threadId: String
  public var kind: String
  public var title: String
  public var preview: String?
  public var agents: [String]
  public var people: [String]?
  public var unread: Int
  public var working: Bool
  public var starred: Bool
  public var lastAt: Double
  public var id: String { threadId }

  public init(
    threadId: String, kind: String, title: String, preview: String? = nil, agents: [String], people: [String]? = nil,
    unread: Int = 0, working: Bool = false, starred: Bool = false, lastAt: Double
  ) {
    (self.threadId, self.kind, self.title, self.preview, self.agents) = (threadId, kind, title, preview, agents)
    (self.people, self.unread, self.working, self.starred, self.lastAt) = (people, unread, working, starred, lastAt)
  }
}

/// The chat list as the server groups it.
public struct ChatList: Codable, Equatable, Sendable {
  public var starred: [ChatRow]
  public var today: [ChatRow]
  public var yesterday: [ChatRow]
  public var earlier: [ChatRow]
  public var archived: [ChatRow]

  var all: [ChatRow] { starred + today + yesterday + earlier + archived }

  mutating func leaveOut(_ which: (ChatRow) -> Bool) {
    starred.removeAll(where: which)
    today.removeAll(where: which)
    yesterday.removeAll(where: which)
    earlier.removeAll(where: which)
    archived.removeAll(where: which)
  }

  init() { (starred, today, yesterday, earlier, archived) = ([], [], [], [], []) }

  public init(from decoder: any Decoder) throws {
    let box = try decoder.container(keyedBy: CodingKeys.self)
    func rows(_ key: CodingKeys) throws -> [ChatRow] { try box.decodeIfPresent(Readable<ChatRow>.self, forKey: key)?.items ?? [] }
    starred = try rows(.starred)
    today = try rows(.today)
    yesterday = try rows(.yesterday)
    earlier = try rows(.earlier)
    archived = try rows(.archived)
  }
}

struct MessagePage: Decodable, Sendable {
  var messages: [Message]
  var hasMore: Bool
  private enum Key: CodingKey { case messages, hasMore }

  init(messages: [Message], hasMore: Bool) { (self.messages, self.hasMore) = (messages, hasMore) }

  init(from decoder: any Decoder) throws {
    let box = try decoder.container(keyedBy: Key.self)
    messages = try box.decode(Readable<Message>.self, forKey: .messages).items
    hasMore = try box.decode(Bool.self, forKey: .hasMore)
  }
}

struct OneMessage: Decodable, Sendable { var message: Message }

/// What an agent has written so far of an answer that is not finished.
struct WritingNow: Decodable, Sendable {
  struct Turn: Decodable, Sendable {
    var turnId: String
    var agentId: String
    var text: String
    var steps: Readable<Step>?
  }
  var turns: [Turn]
}
