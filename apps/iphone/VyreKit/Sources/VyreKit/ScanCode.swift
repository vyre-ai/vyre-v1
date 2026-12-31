import Foundation
#if canImport(CryptoKit)
  import CryptoKit
#endif

/// What the picture on the computer says: where the team is, and a word that works once.
public struct ScanCode: Hashable, Sendable, CustomStringConvertible, CustomDebugStringConvertible, CustomReflectable {
  public enum Trouble: Error, Equatable, Sendable {
    /// A code, but not one of Vyre.
    case notVyre
    /// Reached through a relay, in a closed channel this app does not speak. The word would lie open to the relay, so it is not sent.
    case relay
    /// The way there is not closed to others.
    case notSafe
  }

  public let address: ServerAddress
  let secret: String

  /// `https://acme.vyre.run/#scan=<word>`, and `&box=<key>` when a relay stands between.
  public init(_ text: String) throws(Trouble) {
    guard text.utf8.count <= 4096, let parts = URLComponents(string: text), let scheme = parts.scheme?.lowercased(), ["http", "https"].contains(scheme)
    else { throw .notVyre }
    var inside = URLComponents()
    inside.percentEncodedQuery = parts.percentEncodedFragment
    let fields = inside.queryItems ?? []
    guard let secret = fields.first(where: { $0.name == "scan" })?.value, !secret.isEmpty else { throw .notVyre }
    guard !fields.contains(where: { $0.name == "box" }) else { throw .relay }
    guard let address = ServerAddress(text) else { throw .notSafe }
    (self.address, self.secret) = (address, secret)
  }

  // the word never gets into a log by way of the whole
  public var description: String { "ScanCode(\(address.shown))" }
  public var debugDescription: String { description }
  public var customMirror: Mirror { Mirror(self, children: []) }
}

/// Only this phone holds it, so only this phone can fetch the sign-in it asked for.
public struct PhoneKey: Sendable, CustomStringConvertible, CustomReflectable {
  let word: String
  let challenge: String

  init(word: String, challenge: String) { (self.word, self.challenge) = (word, challenge) }

  #if canImport(CryptoKit)
    public init() {
      let word = SymmetricKey(size: .bits256).withUnsafeBytes { $0.map { String(format: "%02x", $0) }.joined() }
      self.init(word: word, challenge: SHA256.hash(data: Data(word.utf8)).map { String(format: "%02x", $0) }.joined())
    }
  #endif

  public var description: String { "PhoneKey" }
  public var customMirror: Mirror { Mirror(self, children: []) }
}

/// A phone that asked to be let in. The person types the number on their computer.
public struct Knock: Sendable {
  public enum Ended: String, Error, Equatable, Sendable {
    case expired, wrongNumber = "wrong_number", secondPhone = "second_phone", cancelled
  }

  public let number: String
  let address: ServerAddress
  let scanId: String
  let key: PhoneKey
}

extension ServerAddress {
  /// As a person writes it: "acme.vyre.run". What stands there is what is asked, letter by letter.
  public var shown: String { url.absoluteString.replacingOccurrences(of: "https://", with: "") }
}
