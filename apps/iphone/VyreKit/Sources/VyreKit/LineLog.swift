import Foundation
#if canImport(os)
  import os
#endif

/// One ending of the live line: who ended it, with what, and how long it had been open. No message text, no address and no key: the address carries a ticket.
public struct LineEnd: Sendable, Equatable {
  /// "app" closed it itself, "server" said why it closed, "network" lost it without a word, "opening" never got it open.
  public var who: String
  public var code: Int
  public var reason: String
  /// Nil when it was never open.
  public var openMs: Int?

  /// "back" is the other half: how long it was without a line, in openMs.
  var line: String {
    if who == "back" { return "line.back gapMs=\(openMs ?? 0)" }
    return "line.closed who=\(who) code=\(code) openMs=\(openMs.map(String.init) ?? "-") reason=\(reason)"
  }

  /// Only the domain and number of an error: its description and details can hold the address.
  static func name(_ error: any Error) -> String {
    let e = error as NSError
    return "\(e.domain) \(e.code)"
  }
}

enum LineLog {
  static func write(_ end: LineEnd) {
    #if canImport(os)
      Logger(subsystem: "ai.vyre.app", category: "line").notice("\(end.line, privacy: .public)")
    #endif
  }
}
