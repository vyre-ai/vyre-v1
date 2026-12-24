import Foundation

/// Why a call gave no answer. Each case is something the app does differently.
public enum CallError: Error, Equatable, Sendable {
  /// No line, or it broke. The call may still have reached the server.
  case unreachable
  /// Something else answered: a hotel sign-in page, a proxy, a server that is starting.
  case notVyre(status: Int)
  /// This Vyre has trouble or is busy. The same call may work later.
  case busy(Refusal)
  /// The sign-in no longer holds.
  case signedOut(Refusal)
  /// The Vault of this Vyre is locked, so nobody gets in until its owner opens it. The sign-in still holds.
  case vaultLocked(Refusal)
  /// The server understood and said no.
  case refused(Refusal)
}

/// The server's own words. `message` is written for people and may be shown.
public struct Refusal: Equatable, Sendable, Codable {
  public var status: Int
  public var code: String
  public var message: String
  public var reason: String?
}

extension CallError {
  /// Trying the same thing again later can help, and the person has nothing to do.
  public var passes: Bool {
    switch self {
    case .unreachable, .notVyre, .busy, .vaultLocked: true
    case .signedOut, .refused: false
    }
  }
}
