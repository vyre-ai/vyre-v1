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
  public var id: String { messageId }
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
}

/// The chat list as the server groups it.
public struct ChatList: Codable, Equatable, Sendable {
  public var starred: [ChatRow]
  public var today: [ChatRow]
  public var yesterday: [ChatRow]
  public var earlier: [ChatRow]
  public var archived: [ChatRow]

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
  }
  var turns: [Turn]
}
