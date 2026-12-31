import Foundation

/// When it is worth a word that there is no line to the server. Plain values: the time is given in, in seconds that only go up.
public struct NoLine: Equatable, Sendable {
  public enum Trouble: Equatable, Sendable {
    /// The phone has no network.
    case noNetwork
    /// It has one, and the server does not answer.
    case noAnswer
  }

  /// A normal opening and a short drop are over before this.
  public static let patience: Double = 6

  private var inFront = false
  private var open = false
  private var network = true
  /// Calls get through, so only the live line is missing.
  private var answered = false
  private var since: Double = 0

  public init() {}

  /// Every return to the app begins from nothing. A look at the clock or a message from above is no return.
  public mutating func front(at now: Double) {
    guard !inFront else { return }
    inFront = true
    begin(now)
  }

  /// Another Space, with a line of its own.
  public mutating func another(at now: Double) {
    open = false
    begin(now)
  }

  public mutating func back() { inFront = false }

  public mutating func line(open now: Bool, at time: Double) {
    if open, !now { begin(time) }
    open = now
  }

  public mutating func network(_ there: Bool, at time: Double) {
    guard there != network else { return }
    network = there
    if there { begin(time) } else { answered = false }
  }

  /// An ordinary call came back, or did not.
  public mutating func call(answered yes: Bool) { answered = yes }

  public func trouble(at now: Double) -> Trouble? {
    guard inFront, !open, !answered, now - since >= Self.patience else { return nil }
    return cause
  }

  /// Why a call that failed just now failed.
  public var cause: Trouble { network ? .noAnswer : .noNetwork }

  /// When to look again, though nothing happens until then.
  public var due: Double? { inFront && !open ? since + Self.patience : nil }

  private mutating func begin(_ now: Double) { (since, answered) = (now, false) }
}
