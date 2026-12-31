import Foundation

/// The screen of a terminal as the server sends it: letters with the colour signs of a terminal between them.
public enum TerminalText {
  public struct Look: Equatable, Sendable {
    /// 0 to 15 of the sixteen colours, or nil for the usual one.
    public var ink: Int?
    /// Any other colour, as 0xRRGGBB.
    public var exact: Int?
    public var bold = false
    public var dim = false
    /// Letters and ground changed places, as in a menu's chosen line.
    public var turned = false
    public init() {}
  }
  public struct Run: Equatable, Sendable {
    public var text: String
    public var look: Look
  }

  /// One list of runs for each line. Signs that are not about colour are left out.
  public static func lines(_ text: String) -> [[Run]] {
    var look = Look()
    return text.split(separator: "\n", omittingEmptySubsequences: false).map { line in
      var runs: [Run] = []
      var word = ""
      func close() {
        if !word.isEmpty { runs.append(Run(text: word, look: look)) }
        word = ""
      }
      var rest = Substring(line)
      while let letter = rest.popFirst() {
        guard letter == "\u{1B}" else {
          if !letter.isNewline { word.append(letter) }
          continue
        }
        guard rest.first == "[" else {
          rest = rest.dropFirst()
          continue
        }
        rest.removeFirst()
        let numbers = rest.prefix { !($0.isASCII && ("@"..."~").contains($0)) }
        rest = rest.dropFirst(numbers.count)
        if rest.popFirst() == "m" {
          close()
          paint(numbers.split(separator: ";", omittingEmptySubsequences: false).map { Int($0) ?? 0 }, &look)
        }
      }
      close()
      return runs
    }
  }

  /// A line without the empty places at its end, which nobody sees until they take a line of their own. A coloured ground is seen and stays.
  public static func trimmed(_ line: [Run]) -> [Run] {
    var line = line
    while let last = line.last, !last.look.turned {
      let kept = last.text.reversed().drop { $0 == " " }.reversed()
      line[line.count - 1].text = String(kept)
      if !kept.isEmpty { break }
      line.removeLast()
    }
    return line
  }

  private static func paint(_ signs: [Int], _ look: inout Look) {
    var at = 0
    while at < signs.count {
      switch signs[at] {
      case 0: look = Look()
      case 1: look.bold = true
      case 2: look.dim = true
      case 7: look.turned = true
      case 22: (look.bold, look.dim) = (false, false)
      case 27: look.turned = false
      case 30...37: (look.ink, look.exact) = (signs[at] - 30, nil)
      case 90...97: (look.ink, look.exact) = (signs[at] - 82, nil)
      case 39: (look.ink, look.exact) = (nil, nil)
      case 38, 48:
        // a long colour: 38;5;n or 38;2;r;g;b. The one of the ground is passed over.
        let ink = signs[at] == 38
        if at + 2 < signs.count, signs[at + 1] == 5 {
          if ink { (look.ink, look.exact) = signs[at + 2] < 16 ? (signs[at + 2], nil) : (nil, of256(signs[at + 2])) }
          at += 2
        } else if at + 4 < signs.count, signs[at + 1] == 2 {
          if ink { (look.ink, look.exact) = (nil, (signs[at + 2] & 255) << 16 | (signs[at + 3] & 255) << 8 | signs[at + 4] & 255) }
          at += 4
        }
      default: break
      }
      at += 1
    }
  }

  private static func of256(_ n: Int) -> Int {
    if n >= 232 {
      let grey = 8 + (min(n, 255) - 232) * 10
      return grey << 16 | grey << 8 | grey
    }
    let step = [0, 95, 135, 175, 215, 255]
    let cube = n - 16
    return step[cube / 36 % 6] << 16 | step[cube / 6 % 6] << 8 | step[cube % 6]
  }
}
