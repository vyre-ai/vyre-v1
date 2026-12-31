import Foundation

/// What an agent asks in the chat before it goes on. It is answered there too.
public struct Asking: Equatable, Identifiable, Sendable {
  public struct Option: Equatable, Identifiable, Sendable {
    public var id: String
    public var label: String
    public var detail: String
  }
  public var id: String
  public var threadId: String
  public var prompt: String
  public var options: [Option]
  public var several: Bool
  /// Own words are an answer too.
  public var words: Bool
  /// It asks for something done on a computer: a sign-in, a command, a folder.
  public var onComputer: Bool
  public var open: Bool
  /// What was answered, in words.
  public var given: [String]
  /// The line the server writes for the agent once this is answered (modules/chat/handlers/thread.ts, answerBlock).
  public var echo: String? = nil

  /// The way the server takes an answer. Nil while there is none.
  public func answer(_ picked: Set<String>, _ typed: String) -> JSON? {
    let text = typed.trimmingCharacters(in: .whitespacesAndNewlines)
    let keys = options.map(\.id).filter(picked.contains)
    guard !keys.isEmpty || (words && !text.isEmpty) else { return nil }
    return .object(["keys": .array(keys.map { .string($0) }), "text": .string(words && (several || keys.isEmpty) ? text : "")])
  }
}

/// The steps an agent wants to take, to be agreed to first.
public struct Plan: Equatable, Identifiable, Sendable {
  public struct Step: Equatable, Sendable {
    public var text: String
    public var detail: String
  }
  public var id: String
  public var threadId: String
  public var title: String
  public var steps: [Step]
  public var file: Made?
  public var state: String
  public var open: Bool { state == "proposed" }
}

extension Part {
  public var question: Asking? {
    guard type == "question", let data, !data["prompt"].text.isEmpty, !data["threadId"].text.isEmpty else { return nil }
    let mode = data["mode"].text
    let options = data["options"].list.map { Asking.Option(id: $0["key"].text, label: $0["label"].text, detail: $0["detail"].text) }
    let given = data["answer"].list.isEmpty ? [data["answer"]] : data["answer"].list
    let picks = given.map { one in
      if case .object = one { return one["other"].text }
      return options.first { $0.id == one.text }.map { "\($0.label) (\($0.id))" } ?? one.text
    }.filter { !$0.isEmpty }
    return Asking(
      id: id, threadId: data["threadId"].text, prompt: data["prompt"].text, options: mode == "free" ? [] : options, several: mode == "multi",
      words: mode == "free" || options.isEmpty || data["allowOther"].isTrue,
      onComputer: data["card"] != .null || options.contains { $0.id.hasPrefix("mount:") },
      open: (state ?? "waiting") == "waiting" && data["answer"] == .null && !data["withdrawn"].isTrue,
      given: given.map { one in one["other"].text.isEmpty ? options.first { $0.id == one.text }?.label ?? one.text : one["other"].text }.filter { !$0.isEmpty },
      echo: picks.isEmpty ? nil : "Answered: " + picks.joined(separator: ", "))
  }

  public var plan: Plan? {
    guard type == "plan", let data, !data["planId"].text.isEmpty, !data["threadId"].text.isEmpty else { return nil }
    return Plan(
      id: data["planId"].text, threadId: data["threadId"].text, title: data["title"].text,
      steps: data["steps"].list.map { .init(text: $0["text"].text, detail: $0["detail"].text) },
      file: data["docFileId"].text.isEmpty ? nil : Made(id: data["docFileId"].text, title: ""), state: data["state"].text)
  }
}
