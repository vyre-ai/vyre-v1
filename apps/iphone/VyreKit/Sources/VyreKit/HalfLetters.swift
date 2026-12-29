import Foundation

/// A server that cuts a text in the middle of an emoji sends half a letter, written `\ud83d`. The reader on the phone then refuses the whole answer, so one long line would hide everything beside it.
enum HalfLetters {
  /// The same words with each lone half written as the mark for an unreadable letter.
  static func mended(_ data: Data) -> Data {
    var bytes = [UInt8](data)
    var at = 0
    while at < bytes.count {
      guard bytes[at] == UInt8(ascii: "\\") else {
        at += 1
        continue
      }
      guard let half = code(bytes, at), (0xD800...0xDFFF).contains(half) else {
        at += 2
        continue
      }
      if half < 0xDC00, let next = code(bytes, at + 6), (0xDC00...0xDFFF).contains(next) {
        at += 12
        continue
      }
      bytes.replaceSubrange(at + 2..<at + 6, with: Array("fffd".utf8))
      at += 6
    }
    return Data(bytes)
  }

  private static func code(_ bytes: [UInt8], _ at: Int) -> UInt32? {
    guard at + 6 <= bytes.count, bytes[at] == UInt8(ascii: "\\"), bytes[at + 1] == UInt8(ascii: "u") else { return nil }
    return UInt32(String(decoding: bytes[at + 2..<at + 6], as: UTF8.self), radix: 16)
  }
}
