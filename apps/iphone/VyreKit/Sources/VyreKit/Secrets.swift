import Foundation

/// Where the sign-in is kept. On the phone that is the Keychain; tests keep it in memory.
public protocol Secrets: Sendable {
  /// Nil when there is none. Throws when it cannot be read now, which is not the same: a phone that has not been unlocked since it started keeps its Keychain shut.
  func read(_ name: String) throws -> Data?
  func write(_ name: String, _ value: Data) throws
  func remove(_ name: String) throws
}

public struct SecretsError: Error, Equatable, Sendable {
  public var status: Int32
  public init(status: Int32) { self.status = status }
}

#if canImport(Security)
  import Security

  /// Readable after the first unlock, so a notification can be handled with the screen off. Never copied to another phone or a backup.
  public struct KeychainSecrets: Secrets {
    private let service: String
    public init(service: String = "run.vyre.app") { self.service = service }

    private func item(_ name: String) -> [CFString: Any] {
      [kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: name]
    }

    public func read(_ name: String) throws -> Data? {
      var query = item(name)
      query[kSecReturnData] = true
      var found: CFTypeRef?
      let status = SecItemCopyMatching(query as CFDictionary, &found)
      if status == errSecItemNotFound { return nil }
      guard status == errSecSuccess, let data = found as? Data else { throw SecretsError(status: status) }
      return data
    }

    public func write(_ name: String, _ value: Data) throws {
      let content: [CFString: Any] = [
        kSecValueData: value, kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
      ]
      var status = SecItemUpdate(item(name) as CFDictionary, content as CFDictionary)
      if status == errSecItemNotFound {
        status = SecItemAdd(item(name).merging(content) { _, new in new } as CFDictionary, nil)
      }
      guard status == errSecSuccess else { throw SecretsError(status: status) }
    }

    public func remove(_ name: String) throws {
      let status = SecItemDelete(item(name) as CFDictionary)
      guard status == errSecSuccess || status == errSecItemNotFound else { throw SecretsError(status: status) }
    }
  }
#endif
