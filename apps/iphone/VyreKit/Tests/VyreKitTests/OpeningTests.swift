import Foundation
import Testing
@testable import VyreKit

/// Chats that are started on the phone, and pages that look at one question.
@Suite struct Openings {
  @Test func aChatStartsAtOnceAndIsMadeOnceTheLineIsBack() async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let line = phone.line
    let session = try await phone.signIn(vyre)
    line.set(.before)
    let place = try await session.start(Opening(agentIds: [vyre.ready.agentId]), saying: "Pears for breakfast")
    #expect(Opening.isPlace(place))
    var shown = await session.chat(place).makeAsyncIterator()
    let first = await shown.next()
    #expect(first?.rows.count == 1, "it stands there before the server knows of it")
    // the app is closed and opened again without a line: only the disk knows
    #expect(await session.allUnsent().first?.opening != nil)
    line.set(.none)
    await session.wake()
    let threadId = try await soon { await session.threadId(of: place) == place ? nil : await session.threadId(of: place) }
    try await soon { try vyre.bodies(in: threadId) == ["Pears for breakfast"] ? true : nil }
    // whoever looked at its first place is told where it is
    var where_ = first?.threadId
    while where_ != threadId { where_ = await shown.next()?.threadId }
  }

  @Test func aLostAnswerMakesNoSecondChat() async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let line = phone.line
    let session = try await phone.signIn(vyre)
    line.set(.after)
    let place = try await session.start(Opening(agentIds: [vyre.ready.agentId]), saying: "Once")
    _ = try await session.send("Twice", to: place)
    try await Task.sleep(for: .seconds(1))
    line.set(.none)
    await session.wake()
    let threadId = try await soon { await session.threadId(of: place) == place ? nil : await session.threadId(of: place) }
    try await soon { try vyre.bodies(in: threadId).filter { ["Once", "Twice"].contains($0) } == ["Once", "Twice"] ? true : nil }
    let all = try vyre.call("threads.list", ["kind": ["chat"], "limit": 50])["threads"] as? [[String: Any]] ?? []
    #expect(all.count == 2, "the first chat and this one")
  }

  @Test func aChatTheServerWillNotStartIsHeldWithItsWords() async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    _ = try await session.start(Opening(agentIds: ["agt_nobody"]), saying: "Hello?")
    let held = try await soon { await session.allUnsent().first { $0.state != .waiting } }
    guard case .held(.refused(let refusal)) = held.state else { throw TestError(what: "not held: \(held.state)") }
    #expect(!refusal.message.isEmpty)
  }

  @Test func aLookShowsWhatThePhoneHasThenWhatIsNewAndGoesWithTheRest() async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    var looks = await session.look("agents.list", ["limit": 20]).makeAsyncIterator()
    #expect(await looks.next()?.answer == nil)
    let got = await looks.next()
    #expect(got?.fresh == true)
    #expect(got?.answer?["agents"].list.isEmpty == false)
    let kept = (await session.keptFolder).appendingPathComponent("looks")
    #expect(try FileManager.default.contentsOfDirectory(atPath: kept.path).count == 1)
    var no = await session.look("agents.get", ["agentId": "agt_nobody"]).makeAsyncIterator()
    _ = await no.next()
    guard case .refused = await no.next()?.failed else { throw TestError(what: "the refusal was not said") }
    await session.forget()
    #expect(await looks.next()?.answer == nil)
  }

  @Test func aFileComesWholeAndIsKeptOnlyInItsFolder() async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    let roots = try vyre.call("files.tree", [:])["roots"] as? [[String: Any]] ?? []
    let mine = roots.first { $0["key"] as? String == "personal" }?["folderId"] as? String ?? ""
    let words = String(repeating: "All five papers. ", count: 9000)
    let made = try vyre.call(
      "files.create", ["folderId": mine, "name": "papers.txt", "content": ["text": words], "idempotencyKey": "f1"])
    let fileId = (made["file"] as? [String: Any])?["fileId"] as? String ?? ""
    let place = try await session.file(fileId, version: 1, name: "../../papers.txt")
    #expect(place.path.hasPrefix((await session.keptFolder).path))
    #expect(try String(contentsOf: place, encoding: .utf8) == words)
    #expect(await session.keptSize() >= words.utf8.count)
    await session.forget()
    #expect(!FileManager.default.fileExists(atPath: place.path))
  }

  @Test func namesOfFilesStayPlain() {
    #expect(KeptFiles.plain("../../a.txt") == "File.. .. a.txt")
    #expect(KeptFiles.plain("Plan.md") == "Plan.md")
    #expect(KeptFiles.plain("") == "File")
    #expect(Question.file("a") != Question.file("b"))
  }
}

/// Asks until there is an answer, or says after some seconds that there was none.
@discardableResult
private func soon<T: Sendable>(_ ask: () async throws -> T?) async throws -> T {
  for _ in 0..<400 {
    if let it = try await ask() { return it }
    try await Task.sleep(for: .milliseconds(50))
  }
  throw TestError(what: "it did not come")
}
