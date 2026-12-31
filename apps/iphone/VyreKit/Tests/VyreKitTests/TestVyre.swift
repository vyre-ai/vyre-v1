import Foundation
#if canImport(Glibc)
import Glibc
#else
import Darwin
#endif

// outside the class, where kill means the system's own
private func signalTo(_ pid: Int32, _ what: Int32) { _ = kill(pid, what) }
@testable import VyreKit
#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif

struct TestError: Error { var what: String }

/// A real Vyre 2.0 in a process of its own (test/iphone-kit-server.ts at the top of the repository). It can be killed at any moment and started again on the same data.
final class TestVyre: @unchecked Sendable {
  struct Ready: Decodable {
    var url: String
    var username: String
    var password: String
    var me: String
    var agentId: String
    var threadId: String
  }
  let dir: URL
  private(set) var ready: Ready!
  private var process: Process!
  private var input: FileHandle!
  private var output: FileHandle!
  private var rest = Data()

  init() throws {
    dir = FileManager.default.temporaryDirectory.appendingPathComponent("vyrekit-" + UUID().uuidString)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    try start()
  }

  deinit {
    kill()
    try? FileManager.default.removeItem(at: dir)
  }

  var address: ServerAddress { ServerAddress(ready.url)! }

  func start() throws {
    let boot = URL(fileURLWithPath: #filePath + "/../../../../../../test/iphone-kit-server.ts").standardizedFileURL
    let port = ready.flatMap { URL(string: $0.url)?.port } ?? 0
    let (into, out) = (Pipe(), Pipe())
    process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
    process.arguments = ["node", boot.path, dir.appendingPathComponent("data").path, String(port)]
    try FileManager.default.createDirectory(at: dir.appendingPathComponent("data"), withIntermediateDirectories: true)
    process.standardInput = into
    process.standardOutput = out
    let log = dir.appendingPathComponent("log")
    if !FileManager.default.fileExists(atPath: log.path) { try Data().write(to: log) }
    let errors = try FileHandle(forWritingTo: log)
    try errors.seekToEnd()
    process.standardError = errors
    try process.run()
    (input, output, rest) = (into.fileHandleForWriting, out.fileHandleForReading, Data())
    struct First: Decodable { var ready: Ready }
    while true {
      let line = try readLine()
      if let first = try? JSONDecoder().decode(First.self, from: line) {
        ready = first.ready
        return
      }
    }
  }

  /// As a power cut: nothing in it gets to say goodbye.
  func kill() {
    guard process?.isRunning == true else { return }
    signalTo(process.processIdentifier, SIGKILL)
    // waitUntilExit can sit for ever on a Mac when another thread started the process
    while process.isRunning { usleep(10_000) }
  }

  /// As a server that hangs: the connections stay open and nothing answers.
  func freeze() { signalTo(process.processIdentifier, SIGSTOP) }
  func thaw() { signalTo(process.processIdentifier, SIGCONT) }

  /// What the assistant writes next.
  func script(_ answer: [String: Any]) throws { _ = try tell(["do": "script", "answer": answer]) }

  /// As the person does on their computer.
  func call(_ cap: String, _ input: [String: Any]) throws -> [String: Any] {
    try tell(["do": "call", "cap": cap, "input": input])["ok"] as? [String: Any] ?? [:]
  }

  /// What the person's code app shows now, or some steps of half a minute later.
  func code(_ secret: String, _ later: Int) throws -> String { try tell(["do": "code", "secret": secret, "later": later])["ok"] as? String ?? "" }

  /// Whether the person's private Vault items are open on the server, as on a computer they work at.
  func vaultIsOpen() throws -> Bool {
    let said = try tell(["do": "vault"])["ok"] as? [String: Any] ?? [:]
    guard let open = said["held"] as? Int else { throw TestError(what: "no Vault state: \(said)") }
    return open > 0
  }

  func bodies(in threadId: String? = nil) throws -> [String] {
    let page = try call("chat.messages.list", ["threadId": threadId ?? ready.threadId, "limit": 200])
    return (page["messages"] as? [[String: Any]] ?? []).compactMap { $0["body"] as? String }
  }

  private func tell(_ what: [String: Any]) throws -> [String: Any] {
    try input.write(contentsOf: JSONSerialization.data(withJSONObject: what) + Data("\n".utf8))
    while true {
      guard let said = try JSONSerialization.jsonObject(with: readLine()) as? [String: Any] else { continue }
      if let error = said["error"] { throw TestError(what: "\(error)") }
      return said
    }
  }

  private func readLine() throws -> Data {
    while true {
      if let end = rest.firstIndex(of: 10) {
        let line = Data(rest[rest.startIndex..<end])
        rest = Data(rest[rest.index(after: end)...])
        return line
      }
      let more = output.availableData
      if more.isEmpty {
        let log = (try? String(contentsOf: dir.appendingPathComponent("log"), encoding: .utf8)) ?? ""
        throw TestError(what: "the test server is gone: \(log.suffix(1500))")
      }
      rest += more
    }
  }
}

final class MemorySecrets: Secrets, @unchecked Sendable {
  private let lock = NSLock()
  private var all: [String: Data] = [:]
  /// A phone that was not unlocked since it started.
  var shut = false
  private func open<T>(_ work: () -> T) throws -> T {
    lock.lock()
    defer { lock.unlock() }
    if shut { throw SecretsError(status: -25308) }
    return work()
  }
  func read(_ name: String) throws -> Data? { try open { all[name] } }
  func write(_ name: String, _ value: Data) throws { try open { all[name] = value } }
  func remove(_ name: String) throws { try open { all[name] = nil } }
}

/// The phone's line, which a test can cut.
final class TestLine: Transport, @unchecked Sendable {
  enum Cut: Equatable {
    case none, before, after
    /// Only the answers to this one call are lost.
    case answers(String)
    /// The answers to this one call do not come for as long as this is set.
    case holds(String)
  }
  private let real = WebTransport(timeout: 10)
  private let lock = NSLock()
  private var cut = Cut.none
  private var seen: [String] = []

  func set(_ new: Cut) { lock.withLock { cut = new } }
  var paths: [String] { lock.withLock { seen } }

  func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
    let now = lock.withLock {
      seen.append(request.url?.path ?? "")
      return cut
    }
    if now == .before { throw URLError(.notConnectedToInternet) }
    let answer = try await real.send(request)
    // the server did it, and the phone never hears so
    if now == .after || now == .answers(request.url?.path ?? "") { throw URLError(.networkConnectionLost) }
    let held = Cut.holds(request.url?.path ?? "")
    while now == held, lock.withLock({ cut }) == held { try await Task.sleep(for: .milliseconds(10)) }
    return answer
  }
}

/// A phone with the app on it. A second one on the same folder is the app started again.
struct Phone {
  let root: URL
  let secrets: MemorySecrets
  let line = TestLine()
  let accounts: Accounts

  init(root: URL, secrets: MemorySecrets = MemorySecrets()) {
    self.root = root
    self.secrets = secrets
    accounts = Accounts(
      root: root, secrets: secrets, transport: line, sockets: TestSockets(), deviceName: "Dana's iPhone", appVersion: "1.0.0")
  }

  func restarted() -> Phone { Phone(root: root, secrets: secrets) }

  func signIn(_ vyre: TestVyre) async throws -> Session {
    guard case .signedIn(let account) = try await accounts.signIn(vyre.address, username: vyre.ready.username, password: vyre.ready.password),
      let session = try await accounts.open(account)
    else { throw TestError(what: "not signed in") }
    return session
  }
}

/// The first value that fits, or an error after some seconds that says what was there last.
func first<T: Sendable>(
  _ stream: AsyncStream<T>, within seconds: Double = 20, _ what: String, _ fits: @escaping @Sendable (T) -> Bool
) async throws -> T {
  let looking = Task { () -> (T?, T?) in
    var last: T?
    for await value in stream {
      if fits(value) { return (value, value) }
      last = value
    }
    return (nil, last)
  }
  let clock = Task {
    try await Task.sleep(for: .seconds(seconds))
    looking.cancel()
  }
  let (found, last) = await looking.value
  clock.cancel()
  guard let found else { throw TestError(what: "never seen: \(what). Last: \((last as? Chat)?.texts.description ?? "\(String(describing: last))")") }
  return found
}

extension Chat {
  var texts: [String] {
    rows.map {
      switch $0 {
      case .saved(let message): message.body
      case .unsent(let item): "unsent:" + item.body
      case .writing(let turn): "writing:" + turn.text
      }
    }
  }
}
