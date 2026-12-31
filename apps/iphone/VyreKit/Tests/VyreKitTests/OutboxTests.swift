import Foundation
import Testing
#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif
@testable import VyreKit

@Suite struct Sending {
  private func folder() -> URL { FileManager.default.temporaryDirectory.appendingPathComponent("outbox-" + UUID().uuidString) }

  @Test func aYesIsToldFromAMessage() {
    for yes in ["yes", "Yes!", "ok, go ahead", "send it", "Yes please", "@Ada yes", "sounds good, thanks", "Ada, yes"] {
      #expect(isGoAhead(yes, names: ["Ada"]), "\(yes)")
    }
    for no in ["yes but change the date", "no", "ok so what is next", "send it to Lee", "yes?", "", "ye\u{200B}s"] {
      #expect(!isGoAhead(no, names: ["Ada"]), "\(no)")
    }
  }

  // the moment of the kill moves through the whole of the server's work
  @Test(arguments: [[0, 7, 10, 14], [4, 8, 11, 16], [6, 9, 12, 20]])
  func aKilledServerNeverLosesOrDoublesAMessage(moments: [Int]) async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    let server = try Server(address: vyre.address, token: phone.token(session.account), transport: WebTransport(timeout: 10))
    var sent: [String] = []
    let box = folder()
    for (round, ms) in moments.enumerated() {
      let outbox = try Outbox(folder: box)
      let body = "round \(round)"
      sent.append(body)
      try await outbox.add(body, to: vyre.ready.threadId)
      async let result = outbox.send(through: server) { _ in }
      try await Task.sleep(for: .milliseconds(ms))
      vyre.kill()
      let first = await result
      try vyre.start()
      // the app was closed too: only the disk knows
      let after = try Outbox(folder: box)
      let left = await after.unsent.count
      let there = try vyre.bodies().contains(body)
      print("killed after \(ms) ms: \(first), \(left) on the phone, on the server: \(there)")
      #expect(left == 1 || there, "it is nowhere")
      #expect(await after.send(through: server) { _ in } == .done)
      #expect(await after.unsent.isEmpty)
    }
    #expect(try vyre.bodies().filter { $0.hasPrefix("round") } == sent)
  }

  @Test func theLostAnswerTwoAtOnceAndLateMessages() async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    let token = try phone.token(session.account)
    let line = TestLine()
    let server = Server(address: vyre.address, token: token, transport: line)
    let thread = vyre.ready.threadId
    let clock = Clock()
    let outbox = try Outbox(folder: folder(), now: { clock.now })

    // the server has it, the phone never heard so
    line.set(.after)
    try await outbox.add("lost answer", to: thread)
    #expect(await outbox.send(through: server) { _ in } == .later)
    #expect(await outbox.unsent.map(\.body) == ["lost answer"])
    // a yes whose answer was lost too, and one that never left; both are found out about late
    line.set(.none)
    #expect(await outbox.send(through: server) { _ in } == .done)
    line.set(.after)
    try await outbox.add("yes", to: thread)
    #expect(await outbox.send(through: server) { _ in } == .later)
    clock.now += 600
    line.set(.none)
    #expect(await outbox.send(through: server) { _ in } == .done)
    #expect(await outbox.unsent.isEmpty, "the late yes had arrived in time")
    line.set(.before)
    try await outbox.add("ok go ahead", to: thread)
    try await outbox.add("and this is a normal one", to: thread)
    #expect(await outbox.send(through: server) { _ in } == .later)
    clock.now += 600
    line.set(.none)
    #expect(await outbox.send(through: server) { _ in } == .done)
    let held = await outbox.unsent
    #expect(held.map(\.body) == ["ok go ahead"])
    #expect(held.first?.state == .held(.lateYes))
    #expect(try vyre.bodies().filter { $0.hasPrefix("ok go") }.isEmpty)
    try await outbox.sendAnyway(held[0].id)
    #expect(await outbox.send(through: server) { _ in } == .done)
    // a day later
    try await outbox.add("old news", to: thread)
    clock.now += 25 * 3600
    #expect(await outbox.send(through: server) { _ in } == .done)
    #expect(await outbox.unsent.first?.state == .held(.old))
    try await outbox.discard(outbox.unsent[0].id)
    // a chat that is not there: the server's own words, and the next message is not stopped by it
    try await outbox.add("nowhere", to: "thr_nope")
    try await outbox.add("goes on", to: thread)
    #expect(await outbox.send(through: server) { _ in } == .done)
    if case .held(.refused(let refusal))? = await outbox.unsent.first?.state { #expect(!refusal.message.isEmpty) } else { Issue.record("not held") }

    // two at the same moment with one id and two numbers
    let id = "msg_" + UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
    @Sendable func post(_ key: String) async -> String {
      do {
        let one: OneMessage = try await server.call(
          "chat.post", ["threadId": thread, "body": "twin", "clientId": id, "idempotencyKey": key])
        return one.message.messageId
      } catch { return "\(error)" }
    }
    async let a = post("ka"), b = post("kb")
    let both = await [a, b]
    print("two at once: \(both)")
    #expect(both.contains(id))
    #expect(
      try vyre.bodies().filter { ["lost answer", "yes", "ok go ahead", "and this is a normal one", "old news", "goes on", "twin"].contains($0) }
        == ["lost answer", "yes", "and this is a normal one", "ok go ahead", "goes on", "twin"])
  }

  /// A web server in front of Vyre turns one message away with a page of its own, or Vyre itself fails on that one every time.
  @Test(arguments: [413, 500])
  func aMessageThatNeverGetsThroughStepsAside(status: Int) async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    let front = Front(status: status)
    let server = try Server(address: vyre.address, token: phone.token(session.account), transport: front)
    let clock = Clock()
    let outbox = try Outbox(folder: folder(), now: { clock.now })
    let big = try await outbox.add("BIG one", to: vyre.ready.threadId)
    try await outbox.add("the one behind it", to: vyre.ready.threadId)

    // nothing gets through at all: that says nothing about this message, however long it lasts
    front.all = true
    for _ in 0..<20 {
      #expect(await outbox.send(through: server) { _ in } == .later)
      clock.now += 60
    }
    #expect(await outbox.unsent.map(\.state) == [.waiting, .waiting])

    front.all = false
    if status == 500 {
      // trouble that may pass: a few quick tries are not enough to give up on it
      for _ in 0..<10 { #expect(await outbox.send(through: server) { _ in } == .later) }
      #expect(await outbox.unsent.first?.state == .waiting)
      clock.now += 200
    }
    #expect(await outbox.send(through: server) { _ in } == .done)
    let left = await outbox.unsent
    #expect(left.map(\.id) == [big.id])
    if case .held(.refused(let why))? = left.first?.state { #expect(!why.message.isEmpty) } else { Issue.record("not held") }
    #expect(try vyre.bodies().contains("the one behind it"))
    // the person decides: once more, and then not any more
    try await outbox.sendAnyway(big.id)
    #expect(await outbox.send(through: server) { _ in } == (status == 500 ? .later : .done))
    if status == 500 {
      for _ in 0..<5 { _ = await outbox.send(through: server) { _ in } }
      clock.now += 200
      #expect(await outbox.send(through: server) { _ in } == .done)
    }
    try await outbox.discard(big.id)
    #expect(await outbox.unsent.isEmpty)
  }

  /// Taken back after a try that was cut off: in one case the server has it already, in the other it never came.
  @Test(arguments: [TestLine.Cut.after, .before]) func oneThatIsTakenBackIsNowhereInTheEnd(cut: TestLine.Cut) async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    let server = try Server(address: vyre.address, token: phone.token(session.account), transport: phone.line)
    let box = folder()
    let outbox = try Outbox(folder: box)
    phone.line.set(cut)
    let item = try await outbox.add("taken back", to: vyre.ready.threadId)
    #expect(await outbox.send(through: server) { _ in } == .later)
    #expect(try vyre.bodies().contains("taken back") == (cut == .after))
    try await outbox.discard(item.id)
    #expect(await outbox.unsent.isEmpty)
    #expect(await outbox.send(through: server) { _ in } == .later)
    // the app was closed meanwhile, and it still knows
    phone.line.set(.none)
    let after = try Outbox(folder: box)
    #expect(await after.unsent.isEmpty)
    #expect(await after.send(through: server) { _ in Issue.record("it came back") } == .done)
    #expect(!(try vyre.bodies().contains("taken back")))
    #expect(try FileManager.default.contentsOfDirectory(atPath: box.path).isEmpty)
  }

  /// However long there is no line, and however often it is tried: what was taken back goes, and the message behind it comes.
  @Test func oneThatIsTakenBackWaitsForTheLine() async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    let server = try Server(address: vyre.address, token: phone.token(session.account), transport: phone.line)
    let clock = Clock()
    let outbox = try Outbox(folder: folder(), now: { clock.now })
    phone.line.set(.after)
    let item = try await outbox.add("taken back", to: vyre.ready.threadId)
    #expect(await outbox.send(through: server) { _ in } == .later)
    try await outbox.discard(item.id)
    try await outbox.add("the one behind it", to: vyre.ready.threadId)
    phone.line.set(.before)
    for _ in 0..<20 {
      #expect(await outbox.send(through: server) { _ in } == .later)
      clock.now += 60
    }
    #expect(try vyre.bodies().contains("taken back"))
    // the server is there, but the answers to this one call never come: it does not block the other one for ever
    phone.line.set(.answers("/v1/chat/delete_message"))
    #expect(await outbox.send(through: server) { _ in } == .done)
    #expect(!(try vyre.bodies().contains("taken back")))
    #expect(try vyre.bodies().contains("the one behind it"))
  }

  @Test func oneThatIsTakenBackWhileItIsOnItsWay() async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    let server = try Server(address: vyre.address, token: phone.token(session.account), transport: phone.line)
    let outbox = try Outbox(folder: folder())
    phone.line.set(.holds("/v1/chat/post"))
    let item = try await outbox.add("taken back", to: vyre.ready.threadId)
    async let done = outbox.send(through: server) { _ in Issue.record("it came back") }
    while !(try vyre.bodies().contains("taken back")) { try await Task.sleep(for: .milliseconds(50)) }
    try await outbox.discard(item.id)
    phone.line.set(.none)
    #expect(await done == .done)
    #expect(!(try vyre.bodies().contains("taken back")))
  }

  /// The answer was lost, but the server can be asked at once.
  @Test func aLostAnswerIsFoundOutRightAway() async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    phone.line.set(.answers("/v1/chat/post"))
    let server = try Server(address: vyre.address, token: phone.token(session.account), transport: phone.line)
    let outbox = try Outbox(folder: folder())
    try await outbox.add("there already", to: vyre.ready.threadId)
    #expect(await outbox.send(through: server) { _ in } == .done)
    #expect(await outbox.unsent.isEmpty)
    #expect(try vyre.bodies().filter { $0 == "there already" }.count == 1)
  }
}

private final class Clock: @unchecked Sendable { var now = Date() }

private final class Front: Transport, @unchecked Sendable {
  private let real = WebTransport(timeout: 10)
  private let status: Int
  var all = false
  init(status: Int) { self.status = status }
  func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
    if all || request.httpBody.map({ String(decoding: $0, as: UTF8.self).contains("BIG") }) == true {
      return (Data("<html>no</html>".utf8), HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!)
    }
    return try await real.send(request)
  }
}
