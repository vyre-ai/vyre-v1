import Foundation

/// A message the person sent that the server has not confirmed yet.
public struct Unsent: Codable, Equatable, Identifiable, Sendable {
  public enum State: Codable, Equatable, Sendable {
    /// It goes out by itself as soon as it can.
    case waiting
    /// It stays until the person decides.
    case held(Why)
  }
  public enum Why: Codable, Equatable, Sendable {
    /// A yes that could not leave in time. What it answered may have changed.
    case lateYes
    /// Older than a day.
    case old
    /// The server said no, in its own words.
    case refused(Refusal)
  }

  /// The id the message will have on the server too. The same id is the same message there, so asking again can never post it twice.
  public let id: String
  public internal(set) var threadId: String
  public let body: String
  public let replyTo: String?
  public let mentions: [Party]
  public let writtenAt: Date
  public internal(set) var state: State = .waiting
  let place: Int
  let isYes: Bool
  /// One number for one try that was cut off and could not be cleared up; the server answers a repeat of it from memory.
  var key: String
  /// When the person last said "send". It is `writtenAt` until they say it again.
  var askedAt: Date
  /// It was on its way once, so the server may have it.
  var tried = false
  /// The person took it back after it was on its way once. It is not shown any more, and stays here until the server surely does not have it.
  var gone: Bool?
  var trouble: Trouble?
  /// What goes with the words. Nil for a message without files.
  public internal(set) var files: [Attached]?
  /// Set on the first message of a chat the server does not have yet.
  public internal(set) var opening: Opening?

  /// Tries that failed while the server could be reached, so what is wrong may be this one message.
  struct Trouble: Codable, Equatable, Sendable {
    var tries: Int
    var since: Date
  }
}

/// Messages on their way out, each in a file of its own. A message is on the disk before it is shown as sent and leaves the disk after the server has it, so nothing that happens in between can lose it.
public actor Outbox {
  public enum Result: Equatable, Sendable {
    /// Nothing that could go is left.
    case done
    /// Try again later: no line, or a server in trouble.
    case later
    case signedOut(Refusal)
  }

  static let yesGoodFor: TimeInterval = 2 * 60
  static let goodFor: TimeInterval = 24 * 60 * 60
  /// So often and for so long a message may fail on its own before it makes way for the ones behind it.
  static let troubleGoodFor = (tries: 5, time: TimeInterval(2 * 60))

  private let folder: URL
  private let now: @Sendable () -> Date
  private var items: [Unsent] = []
  private var nextPlace = 1
  private var sending: Task<Result, Never>?
  private var asked = 0
  private var closed = false
  private var changed: @Sendable ([Unsent]) async -> Void = { _ in }

  /// Throws when what is there cannot be read now, for example before the first unlock. It is never taken for "nothing waits".
  public init(folder: URL, now: @escaping @Sendable () -> Date = { Date() }) throws {
    self.folder = folder
    self.now = now
    let fm = FileManager.default
    guard fm.fileExists(atPath: folder.path) else { return }
    for name in try fm.contentsOfDirectory(atPath: folder.path) where name.hasSuffix(".json") {
      let data = try Data(contentsOf: folder.appendingPathComponent(name))
      // a file this version cannot read stays where it is: a later one may
      if let item = try? JSONDecoder().decode(Unsent.self, from: data) { items.append(item) }
      nextPlace = max(nextPlace, (Int(name.prefix(12)) ?? 0) + 1)
    }
    items.sort { $0.place < $1.place }
    Self.sweep(folder)
  }

  public var unsent: [Unsent] { items.filter { $0.gone != true } }

  func onChange(_ tell: @escaping @Sendable ([Unsent]) async -> Void) { changed = tell }

  /// Throws when the message could not be kept. Then nothing was sent either, and the words must stay in the box the person typed them in.
  @discardableResult
  public func add(
    _ body: String, to threadId: String, replyTo: String? = nil, mentions: [Party] = [], agentNames: [String] = [],
    files: [Chosen] = [], opening: Opening? = nil
  ) async throws -> Unsent {
    if closed { throw CancellationError() }
    var item = Unsent(
      id: "msg_" + Self.random(), threadId: threadId, body: body, replyTo: replyTo, mentions: mentions, writtenAt: now(),
      // words said over a file are about that file, not a yes to something else
      place: nextPlace, isYes: files.isEmpty && isGoAhead(body, names: agentNames), key: Self.random(), askedAt: now())
    item.opening = opening
    if !files.isEmpty { item.files = files.map { Attached(name: $0.name, mime: $0.mime, fileId: $0.fileId) } }
    // the files first: a message that is on the disk has all it needs
    for (i, file) in files.enumerated() where file.fileId == nil { try SafeFile.write(file.data, to: bytes(item, i)) }
    try keep(item)
    nextPlace += 1
    items.append(item)
    await changed(unsent)
    return item
  }

  /// The person looked at a held message and wants it sent after all.
  public func sendAnyway(_ id: String) async throws {
    guard var item = items.first(where: { $0.id == id }), item.state != .waiting else { return }
    item.state = .waiting
    item.askedAt = now()
    // the server may remember its "no" under the old number
    item.key = Self.random()
    try update(item)
    await changed(unsent)
  }

  /// The person takes a message back. One that was on its way already may be on the server: it is deleted there at the next send.
  public func discard(_ id: String) async throws {
    guard var item = items.first(where: { $0.id == id }) else { return }
    if item.state == .waiting && item.tried {
      item.gone = true
      try update(item)
    } else {
      try drop(item)
    }
    await changed(unsent)
  }

  private func takeAway(_ item: Unsent, _ server: Server) async throws {
    do {
      let _: JSON = try await server.call("chat.delete_message", ["threadId": item.threadId, "messageId": item.id])
    } catch CallError.refused {
      // it never got there
    } catch let error as CallError where error.passes {
      // it may not stand in the way of the others for ever; if it is there it shows at the next start, and can be deleted then
      // when the server cannot be asked either, it is the line, and this throws
      var item = item
      if try await find(item, server) != nil { guard try givesUp(&item, error) else { throw error } }
    }
    try drop(item)
  }

  /// Closes unless something is really unsent. `there` are messages the server is known to have, though the answer to their sending is still out. In one go, so no message can slip in between the look and the closing.
  func closeIfEmpty(there: Set<String>) -> [Unsent] {
    let left = unsent.filter { !there.contains($0.id) }
    if left.isEmpty { closed = true }
    return left
  }

  /// It was closed for a sign-out that did not happen.
  func reopen() { closed = false }

  /// Stops for good, and returns when nothing of it writes any more. What waits stays on the disk.
  func close() async {
    closed = true
    sending?.cancel()
    _ = await sending?.value
  }

  /// Sends what waits, oldest first and one at a time. Called again while it runs, it looks once more when it is through, and both callers get the last answer.
  public func send(
    through server: Server, opened: @escaping @Sendable (String, String) async -> Void = { _, _ in },
    arrived: @escaping @Sendable (Message) async -> Void
  ) async -> Result {
    if closed { return .done }
    asked += 1
    if let sending { return await sending.value }
    let task = Task { await self.run(server, opened, arrived) }
    sending = task
    return await task.value
  }

  private func run(
    _ server: Server, _ opened: @Sendable (String, String) async -> Void, _ arrived: @Sendable (Message) async -> Void
  ) async -> Result {
    defer { sending = nil }
    while true {
      let seen = asked
      while let next = items.first(where: { $0.state == .waiting || $0.gone == true }) {
        if closed { return .done }
        do {
          if next.gone == true {
            try await takeAway(next, server)
            continue
          }
          if Opening.isPlace(next.threadId) {
            if let threadId = try await open(next, server) { await opened(next.threadId, threadId) }
            await changed(unsent)
            continue
          }
          let message = try await deliver(next, server)
          if let message {
            // taken back while it was on its way
            if items.first(where: { $0.id == next.id })?.gone == true { continue }
            await arrived(message)
            try drop(next)
          }
          await changed(unsent)
        } catch let error as CallError {
          if case .signedOut(let refusal) = error { return .signedOut(refusal) }
          return .later
        } catch {
          return .later  // the disk said no, or the app is closing
        }
      }
      if seen == asked { return .done }
    }
  }

  /// Makes the chat this message is the first of, and gives everything written in it its real place. Nil when the message is held now.
  private func open(_ waiting: Unsent, _ server: Server) async throws -> String? {
    guard var item = items.first(where: { $0.id == waiting.id }) else { return nil }
    func stays(_ why: Unsent.Why) throws -> String? {
      _ = try hold(item, why)
      return nil
    }
    guard var opening = item.opening else { return try stays(.refused(Self.noChat)) }
    if now().timeIntervalSince(item.askedAt) > Self.goodFor { return try stays(.old) }
    let threadId: String
    do {
      if let there = opening.threadId {
        threadId = there
      } else {
        threadId = try await opening.make(server, key: item.key)
        opening.threadId = threadId
        item.opening = opening
        try update(item)
      }
      try await opening.place(threadId, server)
    } catch CallError.refused(let refusal) {
      return try stays(.refused(refusal))
    } catch let error as CallError where error.passes {
      guard try givesUp(&item, error) else { throw error }
      return try stays(.refused(Self.stopped(error)))
    }
    for var one in items where one.threadId == waiting.threadId {
      (one.threadId, one.opening, one.trouble) = (threadId, nil, nil)
      if one.state == .held(.refused(Self.noChat)) { one.state = .waiting }
      try update(one)
    }
    return threadId
  }

  private static let noChat = Refusal(status: 0, code: "phone.no_chat", message: "This chat could not be started.")

  /// The message as the server has it, or nil when it is held now.
  private func deliver(_ waiting: Unsent, _ server: Server) async throws -> Message? {
    guard var item = items.first(where: { $0.id == waiting.id }) else { return nil }  // taken back a moment ago
    let age = now().timeIntervalSince(item.askedAt)
    // a clock that was set back says nothing about the age, so a yes is not trusted then
    let late: Unsent.Why? =
      item.isYes && (age > Self.yesGoodFor || age < -5) ? .lateYes : age > Self.goodFor ? .old : nil
    if let late {
      if item.tried, let there = try await find(item, server) { return there }
      return try hold(item, late)
    }
    if !item.tried {
      item.tried = true
      try update(item)
    }
    for fresh in [false, true] {
      if fresh {
        item.key = Self.random()
        try update(item)
      }
      do {
        try await upload(&item, server)
        let input = Post(
          threadId: item.threadId, body: item.body, clientId: item.id, idempotencyKey: item.key, replyTo: item.replyTo,
          mentions: item.mentions.isEmpty ? nil : item.mentions, attachments: item.files?.compactMap(\.fileId))
        return try await server.call("chat.post", input, as: OneMessage.self).message
      } catch CallError.refused(let refusal) {
        // a try that was cut off in the middle: the server does not know how it ended, but the message id tells
        let unclear = refusal.reason == "may_have_taken_effect"
        if let there = try await find(item, server) { return there }
        if unclear && !fresh { continue }
        return try hold(item, .refused(refusal))
      } catch let error as CallError where error.passes {
        // Is it the line, or only this message? When the server cannot be asked either, it is the line, and this throws.
        if let there = try await find(item, server) { return there }
        guard try givesUp(&item, error) else { throw error }
        return try hold(item, .refused(Self.stopped(error)))
      }
    }
    return nil
  }

  private func givesUp(_ item: inout Unsent, _ error: CallError) throws -> Bool {
    // something on the way, not Vyre, said no to this message; asking again changes nothing
    if case .notVyre(let status) = error, (400..<500).contains(status), ![408, 425, 429].contains(status) { return true }
    var trouble = item.trouble ?? Unsent.Trouble(tries: 0, since: now())
    trouble.tries += 1
    item.trouble = trouble
    try update(item)
    return trouble.tries >= Self.troubleGoodFor.tries && now().timeIntervalSince(trouble.since) >= Self.troubleGoodFor.time
  }

  /// In the server's words when it had some.
  private static func stopped(_ error: CallError) -> Refusal {
    switch error {
    case .busy(let refusal) where !refusal.message.isEmpty: refusal
    case .notVyre(413): Refusal(status: 413, code: "phone.too_big", message: "This message is too big to get through to your Vyre.")
    default: Refusal(status: 0, code: "phone.not_through", message: "This message did not get through to your Vyre.")
    }
  }

  private func find(_ item: Unsent, _ server: Server) async throws -> Message? {
    do {
      return try await server.call("chat.message.get", ["threadId": item.threadId, "messageId": item.id], as: OneMessage.self).message
    } catch CallError.refused {
      return nil
    }
  }

  private func hold(_ item: Unsent, _ why: Unsent.Why) throws -> Message? {
    var item = item
    item.state = .held(why)
    item.trouble = nil
    try update(item)
    return nil
  }

  /// Puts what is not in Files yet there, one by one, and writes each id down before the next.
  private func upload(_ item: inout Unsent, _ server: Server) async throws {
    guard let files = item.files, files.contains(where: { $0.fileId == nil }) else { return }
    let into = try await Uploads.folder(server)
    for (i, file) in files.enumerated() where file.fileId == nil {
      let data = try Data(contentsOf: bytes(item, i))
      item.files?[i].fileId = try await Uploads.store(data, file, in: into, key: "\(item.key):\(i)", server)
      try update(item)
    }
  }

  // the disk first, then the list: when the disk says no, the list still says what is true
  private func update(_ item: Unsent) throws {
    var item = item
    let at = items.firstIndex { $0.id == item.id }
    // whoever writes this began before it was taken back
    if let at, items[at].gone == true { item.gone = true }
    try keep(item)
    if let at { items[at] = item }
  }

  private func drop(_ item: Unsent) throws {
    // the next one written in the same new chat opens it instead
    if let opening = item.opening, var next = items.first(where: { $0.threadId == item.threadId && $0.id != item.id }) {
      next.opening = opening
      try update(next)
    }
    try SafeFile.remove(file(item))
    for i in (item.files ?? []).indices { try? SafeFile.remove(bytes(item, i)) }
    items.removeAll { $0.id == item.id }
  }

  private func keep(_ item: Unsent) throws { try SafeFile.write(JSONEncoder().encode(item), to: file(item)) }

  private func file(_ item: Unsent) -> URL { folder.appendingPathComponent(Self.stem(item.place) + ".json") }

  private func bytes(_ item: Unsent, _ i: Int) -> URL { folder.appendingPathComponent("\(Self.stem(item.place)).\(i).bytes") }

  private static func stem(_ place: Int) -> String {
    let place = String(place)
    return String(repeating: "0", count: max(0, 12 - place.count)) + place
  }

  /// Bytes whose message is gone or was never written: the app ended in between.
  private static func sweep(_ folder: URL) {
    let fm = FileManager.default
    let names = (try? fm.contentsOfDirectory(atPath: folder.path)) ?? []
    let kept = Set(names.filter { $0.hasSuffix(".json") }.map { $0.prefix(12) })
    for name in names where name.hasSuffix(".bytes") && !kept.contains(name.prefix(12)) {
      try? SafeFile.remove(folder.appendingPathComponent(name))
    }
  }

  private static func random() -> String { UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased() }
}

private struct Post: Encodable {
  var threadId: String
  var body: String
  var clientId: String
  var idempotencyKey: String
  var replyTo: String?
  var mentions: [Party]?
  var attachments: [String]?
}
