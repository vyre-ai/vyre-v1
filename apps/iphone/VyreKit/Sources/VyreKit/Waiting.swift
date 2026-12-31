import Foundation

/// A question or a plan in a chat that waits for a person. The cards above the message box are drawn from the messages themselves, so a card is there the moment its message is.
public struct Waiting: Equatable, Identifiable, Sendable {
  public enum What: Equatable, Sendable {
    case question(Asking)
    case plan(Plan)
  }
  /// The message block it stands in, which the task in "Needs you" names too.
  public let id: String
  public let what: What
  /// Who asks.
  public let author: Party

  /// What is open in these rows, the oldest first: that one is answered first.
  public static func open(_ rows: [Chat.Row]) -> [Waiting] {
    rows.flatMap { row -> [Waiting] in
      guard case .saved(let message) = row else { return [] }
      return (message.blocks ?? []).compactMap { part in
        if let question = part.question, question.open { return Waiting(id: part.id, what: .question(question), author: message.author) }
        if let plan = part.plan, plan.open { return Waiting(id: part.id, what: .plan(plan), author: message.author) }
        return nil
      }
    }
  }

  /// What words in the message box would answer: in a chat with one agent and nobody else, the one thing that waits. Nil means the words are an ordinary message.
  public static func box(_ waiting: [Waiting], others: Int = 0, solo: Bool) -> Waiting? {
    guard solo, others == 0, waiting.count == 1, let one = waiting.first, one.hint != nil else { return nil }
    return one
  }

  /// What the empty box says while it answers this. Nil where words are no answer.
  public var hint: String? {
    switch what {
    case .plan: return "Or say what to change"
    case .question(let question):
      guard question.words, !question.onComputer else { return nil }
      return question.options.isEmpty ? "Your answer" : "Or say it in your own words"
    }
  }

  /// The call that sends these words as the answer. For a question the choices pressed so far go along; for a plan the words are what should be different.
  public func typed(_ words: String, picked: Set<String> = []) -> (call: String, input: JSON)? {
    let text = words.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty, hint != nil else { return nil }
    switch what {
    case .plan(let plan): return ("chat.plan.reject", .object(["threadId": .string(plan.threadId), "planId": .string(plan.id), "note": .string(text)]))
    case .question(let question):
      guard let answer = question.answer(picked, text) else { return nil }
      return ("chat.answer_block", .object(["threadId": .string(question.threadId), "blockId": .string(question.id), "answer": answer]))
    }
  }

  /// The button under a question with several choices.
  public static func send(_ picked: Int) -> String {
    switch picked {
    case 0: "Pick at least one"
    case 1: "Use this one"
    default: "Use these \(picked)"
    }
  }
}

/// The one line that stays where something was asked, once it is answered.
public struct Answered: Equatable, Sendable {
  public var yes: Bool
  public var said: String
  public var about: String

  public init(yes: Bool, said: String, about: String) {
    (self.yes, self.said, self.about) = (yes, said, about)
  }

  public init?(_ question: Asking) {
    guard !question.open else { return nil }
    let given = question.given.joined(separator: ", ")
    self.init(yes: !given.isEmpty, said: given.isEmpty ? "Closed" : given, about: question.prompt)
  }

  /// The messages that only repeat an answer: the server writes "Answered: ..." as the person's own message, so that the agent wakes with it. One for each answered question, and only after it.
  public static func echoes(_ rows: [Chat.Row]) -> Set<String> {
    var waiting: [String: Int] = [:]
    var found: Set<String> = []
    for row in rows {
      guard case .saved(let message) = row else { continue }
      if message.author.kind == "person", let left = waiting[message.body], left > 0 {
        waiting[message.body] = left - 1
        found.insert(message.messageId)
      }
      for part in message.blocks ?? [] {
        if let line = part.question?.echo { waiting[line, default: 0] += 1 }
        // an agreed plan is said the same way; one sent back keeps its words, which say what to change
        if let plan = part.plan, ["approved", "executing", "done"].contains(plan.state) {
          waiting["Plan approved. Go ahead.", default: 0] += 1
          waiting["Plan approved, with my edits. Go ahead.", default: 0] += 1
        }
      }
    }
    return found
  }

  public init?(_ plan: Plan) {
    switch plan.state {
    case "proposed": return nil
    case "rejected": self.init(yes: false, said: "Sent back", about: plan.title)
    case "approved", "done", "executing": self.init(yes: true, said: "Agreed", about: plan.title)
    default: self.init(yes: false, said: "Closed", about: plan.title)
    }
  }
}
