import Foundation

/// One thing an agent did on the way to its answer, in the server's words.
public struct Step: Codable, Equatable, Identifiable, Sendable {
  public var id: String
  public var say: String
  public var state: String
  public var kind: String?
  /// How long it took.
  public var ms: Double?
  /// What it touched, where the person may know it.
  public var more: String?

  public var running: Bool { state == "running" || state == "waiting" }
  public var failed: Bool { state == "failed" }
}

/// Something that stands in a message besides its words: a file that was made, how the work ended, a thing that was done.
public struct Part: Codable, Equatable, Identifiable, Sendable {
  public var id: String
  public var type: String
  public var state: String?
  public var data: JSON?

  /// The steps say these already, and they can be long.
  static let steps: Set = ["tool_call", "tool_result"]
}

extension Message {
  /// How many steps there were, where the server keeps only their number: work that was stopped or did not finish.
  public var stepCount: Int { (blocks ?? []).first { $0.type == "tool_steps" }?.data?["calls"].count ?? 0 }
}

/// Many steps as one line.
public enum StepWords {
  /// What is being done now, or nil before the first step.
  public static func now(_ steps: [Step]) -> String? {
    guard let last = steps.last(where: \.running) ?? steps.last else { return nil }
    return [last.say, last.more ?? ""].filter { !$0.isEmpty }.joined(separator: " ")
  }

  /// "Read prices.html", or "4 steps in 12 seconds".
  public static func done(_ steps: [Step]) -> String {
    let took = lasted(steps.compactMap(\.ms).reduce(0, +))
    if steps.count == 1, let one = steps.first { return one.say }
    return "\(steps.count) steps" + (took.isEmpty ? "" : " in " + took)
  }

  /// Empty for what was over at once.
  public static func lasted(_ ms: Double) -> String {
    let seconds = Int((ms / 1000).rounded())
    switch seconds {
    case ..<1: return ""
    case 1: return "1 second"
    case ..<60: return "\(seconds) seconds"
    case ..<3600: return "\(seconds / 60) min"
    default: return "\(seconds / 3600) h \(seconds % 3600 / 60) min"
    }
  }
}
