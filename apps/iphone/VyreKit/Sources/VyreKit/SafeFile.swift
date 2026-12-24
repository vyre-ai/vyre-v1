import Foundation

/// Files that survive a phone that dies at any moment: a file is either the old one whole or the new one whole.
enum SafeFile {
  /// A plain file name for any text. Ids come from a server, which may be a dishonest one, so they never go into a path as they are. Two different texts never get the same name.
  static func name(_ text: String) -> String {
    text.utf8.map { byte in
      switch byte {
      case UInt8(ascii: "a")...UInt8(ascii: "z"), UInt8(ascii: "0")...UInt8(ascii: "9"): String(UnicodeScalar(byte))
      default: "_" + (byte < 16 ? "0" : "") + String(byte, radix: 16)
      }
    }.joined()
  }

  /// Returns only when the words are on the disk and not just on their way.
  static func write(_ data: Data, to file: URL) throws {
    let fm = FileManager.default
    let folder = file.deletingLastPathComponent()
    try fm.createDirectory(at: folder, withIntermediateDirectories: true)
    let half = folder.appendingPathComponent(".\(file.lastPathComponent).half")
    guard fm.createFile(atPath: half.path, contents: nil, attributes: Self.attributes) else { throw CocoaError(.fileWriteUnknown) }
    let handle = try FileHandle(forWritingTo: half)
    do {
      try handle.write(contentsOf: data)
      try handle.synchronize()
      try handle.close()
    } catch {
      try? handle.close()
      try? fm.removeItem(at: half)
      throw error
    }
    guard rename(half.path, file.path) == 0 else { throw CocoaError(.fileWriteUnknown) }
    settle(folder)
  }

  static func remove(_ file: URL) throws {
    do {
      try FileManager.default.removeItem(at: file)
    } catch CocoaError.fileNoSuchFile {
      return
    }
    settle(file.deletingLastPathComponent())
  }

  /// The name of a file is kept by its folder, so the folder has to reach the disk too.
  private static func settle(_ folder: URL) {
    let fd = open(folder.path, O_RDONLY)
    guard fd >= 0 else { return }
    fsync(fd)
    close(fd)
  }

  /// Encrypted by the phone until it is unlocked for the first time after a start, as the sign-in is.
  private static var attributes: [FileAttributeKey: Any] {
    var all: [FileAttributeKey: Any] = [.posixPermissions: 0o600]
    #if os(iOS)
      all[.protectionKey] = FileProtectionType.completeUntilFirstUserAuthentication
    #endif
    return all
  }
}
