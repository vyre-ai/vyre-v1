import Foundation

/// An answer an agent is writing right now.
public struct Turn: Equatable, Identifiable, Sendable {
  public let id: String
  public let threadId: String
  public let agentId: String
  public internal(set) var text = ""
  /// When this phone first heard of it, for "12 s" while it works.
  public internal(set) var since = Date()
  public internal(set) var steps: [Step] = []
  /// The message it answers, when known.
  public internal(set) var triggerId: String?
  /// No more text comes. The saved message is on its way.
  public internal(set) var ended = false
  /// The message it became. It stays in view until that message is there, so the words never disappear for a moment.
  var messageId: String?
  /// Text that came before the beginning was known.
  var early: [Piece] = []
  /// When something was last heard of it.
  var heardAt: Date

  struct Piece: Equatable, Sendable {
    var at: Int
    var text: String
  }

  /// False when something before it is missing. The server counts positions as JavaScript does, in UTF-16 units; a flag emoji is four of them.
  mutating func add(_ piece: Piece) -> Bool {
    let have = text.utf16.count
    if piece.at > have { return false }
    let known = have - piece.at
    let units = Array(piece.text.utf16)
    if known < units.count { text += String(decoding: units[known...], as: UTF16.self) }
    return true
  }
}

/// All answers being written, from the pieces on the live line. Plain values, no clock and no network of its own.
struct Turns: Equatable, Sendable {
  private(set) var all: [Turn] = []

  /// One frame from the live line. Returns the chat that has to be asked about: the beginning of an answer is missing, or there is a new step.
  mutating func hear(_ frame: TurnFrame, at now: Date) -> String? {
    let d = frame.delta
    guard let threadId = d.threadId else { return nil }
    if d.kind == "end" || d.kind == "final" {
      guard let i = all.firstIndex(where: { $0.id == frame.turn }) else { return nil }
      all[i].heardAt = now
      all[i].ended = true
      if d.kind == "final" {
        if let messageId = d.messageId, !messageId.isEmpty { all[i].messageId = messageId } else { all.remove(at: i) }
      }
      return nil
    }
    guard let agentId = d.agentId else { return nil }
    let i = place(frame.turn, threadId, agentId, now)
    guard !all[i].ended else { return nil }
    all[i].heardAt = now
    if let triggerId = d.triggerId { all[i].triggerId = triggerId }
    // the line only says that there is a step; its words are asked for
    if d.kind == "steps" { return threadId }
    guard d.kind == "delta", let text = d.text else { return nil }
    let piece = Turn.Piece(at: d.at ?? all[i].text.utf16.count, text: text)
    if all[i].add(piece) { return nil }
    all[i].early.append(piece)
    return all[i].early.count == 1 ? threadId : nil
  }

  /// The text so far, as the server has it. `since` is when it was asked: what is not in the answer and was not heard of after that is over, and its message is already saved.
  mutating func fill(_ threadId: String, _ now: WritingNow, askedAt since: Date, at time: Date) {
    for known in now.turns {
      let i = place(known.turnId, threadId, known.agentId, time)
      guard !all[i].ended else { continue }
      _ = all[i].add(.init(at: 0, text: known.text))
      if let steps = known.steps?.items { all[i].steps = steps }
      let early = all[i].early
      all[i].early = []
      for piece in early where !all[i].add(piece) { all[i].early.append(piece) }
    }
    let still = Set(now.turns.map(\.turnId))
    all.removeAll { $0.threadId == threadId && !still.contains($0.id) && $0.messageId == nil && $0.heardAt < since }
  }

  /// The saved messages are here: the answers that became one of them can go. So can one that was finished before they were asked for and is not among them: it was deleted at once.
  mutating func settle(_ saved: Set<String>, askedAt: Date) {
    all.removeAll { turn in turn.messageId.map { saved.contains($0) || turn.heardAt < askedAt } ?? false }
  }

  private mutating func place(_ id: String, _ threadId: String, _ agentId: String, _ now: Date) -> Int {
    if let i = all.firstIndex(where: { $0.id == id }) { return i }
    all.append(Turn(id: id, threadId: threadId, agentId: agentId, heardAt: now))
    return all.count - 1
  }
}

struct TurnFrame: Decodable, Sendable {
  struct Delta: Decodable, Sendable {
    var kind: String
    var threadId: String?
    var agentId: String?
    var text: String?
    var at: Int?
    var triggerId: String?
    var messageId: String?
  }
  var turn: String
  var delta: Delta
}
