import XCTest
@testable import VyreKit

/// The line is never given up before another one carries: made lines here, so the order of opening and closing can be seen.
final class LineRenewTests: XCTestCase {
  func testAQuietLineIsReplacedBeforeItIsClosed() async throws {
    let sockets = Made()
    let heard = Heard()
    let line = LiveLine(
      server: try server(), sockets: sockets, deviceId: "d", appVersion: "1", epoch: nil, quiet: .milliseconds(200),
      note: { heard.add($0) }, tell: { news in if case .closed = news { heard.closed() } })
    await line.start()
    try await until { sockets.all.count == 1 && sockets.all[0].asked }
    try await Task.sleep(for: .milliseconds(400))
    // the app comes back to the front
    await line.start()
    try await until { sockets.all.count == 2 && sockets.all[0].shut }
    XCTAssertEqual(sockets.shutWhenOpened, [false, false], "the old line was closed before the new one was opened")
    XCTAssertFalse(sockets.all[1].shut)
    XCTAssertEqual(heard.closes, 0, "the screens heard of a lost line")
    try await until { heard.ends.filter { $0.who == "back" }.count == 2 }
    let gap = try XCTUnwrap(heard.ends.last { $0.who == "back" }?.openMs)
    XCTAssertLessThan(gap, 100)
    await line.stop()
  }

  func testASilentLineIsReplacedNotJustClosed() async throws {
    let sockets = Made()
    let heard = Heard()
    let line = LiveLine(
      server: try server(), sockets: sockets, deviceId: "d", appVersion: "1", epoch: nil, beat: .milliseconds(50),
      deadAfter: .milliseconds(300), note: { heard.add($0) }, tell: { news in if case .closed = news { heard.closed() } })
    await line.start()
    try await until { sockets.all.count >= 2 && sockets.all[0].shut }
    XCTAssertEqual(sockets.shutWhenOpened.prefix(2), [false, false])
    XCTAssertEqual(heard.closes, 0)
    await line.stop()
  }

  func testALineNearTheRelaysHourIsReplacedBeforeItIsCut() async throws {
    let sockets = Made()
    let heard = Heard()
    let line = LiveLine(
      server: try server(), sockets: sockets, deviceId: "d", appVersion: "1", epoch: nil, beat: .milliseconds(50),
      oldAfter: .milliseconds(300), note: { heard.add($0) }, tell: { news in if case .closed = news { heard.closed() } })
    await line.start()
    try await until { sockets.all.count >= 2 && sockets.all[0].shut }
    XCTAssertEqual(sockets.shutWhenOpened.prefix(2), [false, false], "the old line was closed before the new one was opened")
    XCTAssertEqual(heard.closes, 0, "the screens heard of a lost line")
    XCTAssertTrue(heard.ends.contains { $0.reason == "near the relay's hour" })
    await line.stop()
  }

  func testALineThatJustSpokeIsLeftAlone() async throws {
    let sockets = Made()
    let line = LiveLine(server: try server(), sockets: sockets, deviceId: "d", appVersion: "1", epoch: nil, tell: { _ in })
    await line.start()
    try await until { sockets.all.count == 1 && sockets.all[0].asked }
    await line.start()
    try await Task.sleep(for: .milliseconds(200))
    XCTAssertEqual(sockets.all.count, 1)
    await line.stop()
  }

  private func server() throws -> Server {
    Server(address: try XCTUnwrap(ServerAddress("http://127.0.0.1:1")), token: "t", transport: Ticket())
  }

  private func until(_ true_: () -> Bool) async throws {
    for _ in 0..<300 {
      if true_() { return }
      try await Task.sleep(for: .milliseconds(10))
    }
    XCTFail("it did not happen")
    throw CancellationError()
  }
}

private struct Ticket: Transport {
  func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
    (Data(#"{"data":{"ticket":"t"}}"#.utf8), HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
  }
}

private final class Heard: @unchecked Sendable {
  private let lock = NSLock()
  private var all: [LineEnd] = []
  private var lost = 0
  func add(_ end: LineEnd) { lock.withLock { all.append(end) } }
  func closed() { lock.withLock { lost += 1 } }
  var ends: [LineEnd] { lock.withLock { all } }
  var closes: Int { lock.withLock { lost } }
}

/// A line that answers the hello and then says nothing.
private final class Quiet: Socket, @unchecked Sendable {
  private let lock = NSLock()
  private let said: AsyncStream<String>
  private let say: AsyncStream<String>.Continuation
  private var closed = false
  private var hello = false

  init() { (said, say) = AsyncStream.makeStream() }

  var shut: Bool { lock.withLock { closed } }
  var asked: Bool { lock.withLock { hello } }

  func send(_ text: String) async throws {
    guard text.contains("\"hello\"") else { return }
    lock.withLock { hello = true }
    say.yield(#"{"t":"hello_ok","ok":{"mode":"live","epoch":1}}"#)
  }

  func receive() async throws -> String {
    for await next in said { return next }
    throw URLError(.networkConnectionLost)
  }

  func close() {
    lock.withLock { closed = true }
    say.finish()
  }
}

private final class Made: SocketOpener, @unchecked Sendable {
  private let lock = NSLock()
  private var made: [Quiet] = []
  private var before: [Bool] = []
  var all: [Quiet] { lock.withLock { made } }
  var shutWhenOpened: [Bool] { lock.withLock { before } }

  func open(_ url: URL) async throws -> any Socket {
    let socket = Quiet()
    lock.withLock {
      before.append(made.last?.shut ?? false)
      made.append(socket)
    }
    return socket
  }
}

/// The same against a real server, which closes a phone's older line by itself as soon as the newer one arrives: no screen may hear of a lost line.
final class LineRenewRealTests: XCTestCase {
  func testRenewingAgainstARealServer() async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    let server = Server(address: vyre.address, token: try phone.token(session.account), transport: WebTransport(timeout: 10))
    let ends = Ends()
    let line = LiveLine(
      server: server, sockets: TestSockets(), deviceId: session.account.deviceId, appVersion: "1", epoch: nil,
      note: { ends.add($0) }, tell: { news in if case .closed = news { ends.lost() } })
    await line.start()
    try await until { ends.backs.count == 1 }
    for n in 2...11 {
      await line.renew("the network changed")
      try await until { ends.backs.count == n }
    }
    print("renew gaps ms: \(ends.backs.dropFirst())")
    XCTAssertEqual(ends.screens, 0)
    XCTAssertLessThan(ends.backs.dropFirst().max() ?? 0, 1000)
    await line.stop()
  }

  private func until(_ true_: () -> Bool) async throws {
    for _ in 0..<1000 {
      if true_() { return }
      try await Task.sleep(for: .milliseconds(10))
    }
    XCTFail("it did not happen")
    throw CancellationError()
  }
}

private final class Ends: @unchecked Sendable {
  private let lock = NSLock()
  private var gaps: [Int] = []
  private var closed = 0
  func add(_ end: LineEnd) { if end.who == "back" { lock.withLock { gaps.append(end.openMs ?? 0) } } }
  func lost() { lock.withLock { closed += 1 } }
  var backs: [Int] { lock.withLock { gaps } }
  var screens: Int { lock.withLock { closed } }
}
