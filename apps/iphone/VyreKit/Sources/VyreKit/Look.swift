import Foundation

/// What a page shows of one question to the server: first what the phone has, then what the server says.
public struct Look: Equatable, Sendable {
  /// Nil while nothing is known.
  public internal(set) var answer: JSON?
  /// The server has answered since the app was opened. Until then what is shown may be old.
  public internal(set) var fresh = false
  /// The last try did not work. What was there before stays.
  public internal(set) var failed: Failure?

  public enum Failure: Equatable, Sendable {
    /// No line now. It is asked again by itself.
    case noLine
    /// The server said no, in its own words.
    case refused(String)
  }

  public init(answer: JSON? = nil) { self.answer = answer }
}

/// One question that pages look at.
struct Looked {
  let capability: String
  let input: JSON
  /// Left out for what must not stay on the phone.
  let kept: Bool
  let watch = Watch<Look>()
  var now: Look
  var askedAt = Date.distantPast
}

/// The copy of one answer on the phone. It names its question, so two questions can never be taken for each other.
struct KeptLook: Codable {
  var question: String
  var answer: JSON
}

enum Question {
  /// The same question always has the same words.
  static func name(_ capability: String, _ input: JSON) -> String {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys]
    return capability + " " + ((try? encoder.encode(input)).map { String(decoding: $0, as: UTF8.self) } ?? "")
  }

  /// A short file name for any length of words. Not secret, only spread out.
  static func file(_ name: String) -> String {
    var (a, b): (UInt64, UInt64) = (0xcbf2_9ce4_8422_2325, 0x9e37_79b9_7f4a_7c15)
    for byte in name.utf8 {
      a = (a ^ UInt64(byte)) &* 0x100_0000_01b3
      b = (b ^ UInt64(byte)) &* 0x100_0000_01b3 ^ (b >> 29)
    }
    return String(a, radix: 16) + String(b, radix: 16)
  }
}
