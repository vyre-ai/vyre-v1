import Foundation
#if canImport(Glibc)
import Glibc
private let streamKind = streamKind
private let noSignal = Int32(MSG_NOSIGNAL)
#else
import Darwin
private let streamKind = SOCK_STREAM
private let noSignal: Int32 = 0
#endif

// outside the class, where close and send mean the system's own
private func shutFile(_ fd: Int32) { _ = close(fd) }
private func put(_ fd: Int32, _ from: UnsafeRawPointer, _ count: Int) -> Int { send(fd, from, count, noSignal) }
@testable import VyreKit

/// A small WebSocket client for tests: Linux has none in Foundation that can be relied on.
struct TestSockets: SocketOpener {
  func open(_ url: URL) async throws -> any Socket {
    try await withCheckedThrowingContinuation { done in
      DispatchQueue.global().async { done.resume(with: Result { try TestSocket(url) }) }
    }
  }
}

final class TestSocket: Socket, @unchecked Sendable {
  private let fd: Int32
  private let lock = NSLock()
  private var shut = false
  private let reads = DispatchQueue(label: "socket.read")

  init(_ url: URL) throws {
    fd = socket(AF_INET, streamKind, 0)
    #if canImport(Darwin)
      var one: Int32 = 1
      setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, socklen_t(MemoryLayout<Int32>.size))
    #endif
    var to = sockaddr_in()
    to.sin_family = sa_family_t(AF_INET)
    to.sin_port = in_port_t(UInt16(url.port ?? 80).bigEndian)
    to.sin_addr.s_addr = inet_addr("127.0.0.1")
    let connected = withUnsafePointer(to: &to) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
    }
    guard connected == 0 else {
      shutFile(fd)
      throw TestError(what: "no line")
    }
    let host = "\(url.host ?? ""):\(url.port ?? 80)"
    let ask =
      "GET \(url.path)?\(url.query ?? "") HTTP/1.1\r\nHost: \(host)\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n"
    try write(Array(ask.utf8))
    var head: [UInt8] = []
    while !head.suffix(4).elementsEqual([13, 10, 13, 10]) { head += try read(1) }
    guard String(decoding: head, as: UTF8.self).hasPrefix("HTTP/1.1 101") else {
      close()
      throw TestError(what: "not a live line: " + String(decoding: head.prefix(60), as: UTF8.self))
    }
  }

  deinit { shutFile(fd) }

  func send(_ text: String) async throws { try frame(1, Array(text.utf8)) }

  func receive() async throws -> String {
    try await withCheckedThrowingContinuation { done in
      reads.async { done.resume(with: Result { try self.next() }) }
    }
  }

  func close() {
    lock.withLock {
      if !shut { shutdown(fd, Int32(SHUT_RDWR)) }
      shut = true
    }
  }

  private func next() throws -> String {
    var whole: [UInt8] = []
    while true {
      let head = try read(2)
      var size = Int(head[1] & 127)
      if size == 126 { size = try read(2).reduce(0) { $0 << 8 | Int($1) } }
      if size == 127 { size = try read(8).reduce(0) { $0 << 8 | Int($1) } }
      let body = try read(size)
      switch head[0] & 15 {
      case 8: throw TestError(what: "closed by the server")
      case 9: try frame(10, body)
      case 10: break
      default:
        whole += body
        if head[0] & 128 != 0 { return String(decoding: whole, as: UTF8.self) }
      }
    }
  }

  private func frame(_ kind: UInt8, _ body: [UInt8]) throws {
    var out: [UInt8] = [128 | kind]
    if body.count < 126 { out.append(128 | UInt8(body.count)) } else { out += [128 | 126, UInt8(body.count >> 8), UInt8(body.count & 255)] }
    let mask: [UInt8] = [1, 2, 3, 4]
    out += mask
    out += body.enumerated().map { $1 ^ mask[$0 % 4] }
    try write(out)
  }

  private func write(_ bytes: [UInt8]) throws {
    try lock.withLock {
      var at = 0
      while at < bytes.count {
        let n = bytes[at...].withUnsafeBytes { put(fd, $0.baseAddress!, $0.count) }
        guard n > 0 else { throw TestError(what: "the line broke") }
        at += n
      }
    }
  }

  private func read(_ count: Int) throws -> [UInt8] {
    var out: [UInt8] = []
    var some = [UInt8](repeating: 0, count: 65536)
    while out.count < count {
      let n = recv(fd, &some, min(some.count, count - out.count), 0)
      guard n > 0 else { throw TestError(what: "the line broke") }
      out += some[0..<n]
    }
    return out
  }
}
