import Foundation
#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif

/// An open live line that carries text both ways.
public protocol Socket: Sendable {
  func send(_ text: String) async throws
  /// The next text. Throws when the line is gone.
  func receive() async throws -> String
  func close()
  /// What the other end said when it closed it: nil when it said nothing.
  var closedWith: (code: Int, reason: String)? { get }
}

extension Socket {
  public var closedWith: (code: Int, reason: String)? { nil }
}

/// Opens one. The phone's own is not there on Linux, so the tests bring theirs.
public protocol SocketOpener: Sendable {
  func open(_ url: URL) async throws -> any Socket
}

#if !canImport(FoundationNetworking)
  public struct WebSocketOpener: SocketOpener {
    public init() {}
    public func open(_ url: URL) async throws -> any Socket {
      let task = URLSession(configuration: .ephemeral).webSocketTask(with: url)
      // the server sends frames of up to a megabyte
      task.maximumMessageSize = 4 << 20
      task.resume()
      return WebSocket(task: task)
    }
  }

  private struct WebSocket: Socket {
    let task: URLSessionWebSocketTask
    func send(_ text: String) async throws { try await task.send(.string(text)) }
    func receive() async throws -> String {
      while true {
        if case .string(let text) = try await task.receive() { return text }
      }
    }
    func close() { task.cancel(with: .normalClosure, reason: nil) }
    var closedWith: (code: Int, reason: String)? {
      guard task.closeCode != .invalid else { return nil }
      return (task.closeCode.rawValue, String(decoding: task.closeReason ?? Data(), as: UTF8.self))
    }
  }
#endif
