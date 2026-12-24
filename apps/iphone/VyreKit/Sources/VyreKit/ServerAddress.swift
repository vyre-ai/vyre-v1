import Foundation

/// The address of a person's Vyre, made from what they typed: "acme.vyre.run", "https://acme.vyre.run/" and the link of any page in it are the same one.
public struct ServerAddress: Hashable, Sendable, Codable {
  public let url: URL

  /// Nil when it is not an address. Without encryption only this same machine is allowed, because the password travels over it.
  public init?(_ typed: String) {
    let text = typed.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty, !text.contains(where: \.isWhitespace) else { return nil }
    guard var parts = URLComponents(string: text.contains("://") ? text : "https://" + text) else { return nil }
    guard let scheme = parts.scheme?.lowercased(), let host = parts.host?.lowercased(), !host.isEmpty else { return nil }
    guard parts.user == nil, parts.password == nil else { return nil }
    let local = host == "localhost" || host == "127.0.0.1"
    guard scheme == "https" || (scheme == "http" && local) else { return nil }
    parts.scheme = scheme
    parts.host = host
    parts.path = ""
    parts.query = nil
    parts.fragment = nil
    guard let url = parts.url else { return nil }
    self.url = url
  }
}
