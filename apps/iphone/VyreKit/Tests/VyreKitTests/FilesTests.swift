import Foundation
import Testing
@testable import VyreKit

@Suite struct SendingFiles {
  private func folder() -> URL { FileManager.default.temporaryDirectory.appendingPathComponent("outbox-" + UUID().uuidString) }

  /// Small ones travel inside the call, big ones through an upload address.
  private let chosen = [
    Chosen(name: "note.txt", mime: "text/plain", data: Data("hello".utf8)),
    Chosen(name: "photo.jpg", mime: "image/jpeg", data: Data(repeating: 7, count: Chosen.inline + 10)),
  ]

  private func attached(_ vyre: TestVyre) throws -> [[String]] {
    let page = try vyre.call("chat.messages.list", ["threadId": vyre.ready.threadId, "limit": 200])
    return (page["messages"] as? [[String: Any]] ?? []).compactMap { $0["attachments"] as? [String] }.filter { !$0.isEmpty }
  }

  private func size(_ id: String, _ vyre: TestVyre) throws -> Int? {
    (try vyre.call("files.get", ["fileId": id])["file"] as? [String: Any])?["size"] as? Int
  }

  // the answer to each kind of call is lost in turn, and the app is closed in between
  @Test(arguments: ["/v1/files/tree", "/v1/files/create", "/v1/files/upload_url", "/v1/chat/post"])
  func aCutLineNeverLosesOrDoublesAFile(lost: String) async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    let line = TestLine()
    let server = Server(address: vyre.address, token: try phone.token(session.account), transport: line)
    let box = folder()
    let outbox = try Outbox(folder: box)
    line.set(.answers(lost))
    try await outbox.add("look at these", to: vyre.ready.threadId, files: chosen)
    _ = await outbox.send(through: server) { _ in }

    line.set(.none)
    let after = try Outbox(folder: box)
    #expect(await after.send(through: server) { _ in } == .done)
    #expect(await after.unsent.isEmpty)
    let there = try attached(vyre)
    #expect(there.count == 1, "one message")
    let ids = there.first ?? []
    #expect(ids.count == 2)
    #expect(try ids.map { try size($0, vyre) } == chosen.map(\.data.count))
    #expect((try? FileManager.default.contentsOfDirectory(atPath: box.path)) == [], "nothing is left on the phone")
  }

  @Test func wordsAreNotNeededWithAFile() async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    let server = Server(address: vyre.address, token: try phone.token(session.account), transport: WebTransport(timeout: 10))
    let outbox = try Outbox(folder: folder())
    try await outbox.add("", to: vyre.ready.threadId, files: [chosen[0]])
    #expect(await outbox.send(through: server) { _ in } == .done)
    let left = await outbox.unsent.map(\.state)
    #expect(left.isEmpty, "\(left)")
    #expect(try attached(vyre).count == 1)
  }

  /// The server takes no more than 256 KB inside the call, and most photos are between that and a few MB.
  @Test(arguments: [262_144, 262_145, 1_048_576])
  func anyOrdinarySizeArrives(bytes: Int) async throws {
    let vyre = try TestVyre()
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    let server = Server(address: vyre.address, token: try phone.token(session.account), transport: WebTransport(timeout: 10))
    let outbox = try Outbox(folder: folder())
    let photo = Chosen(name: "photo.jpg", mime: "image/jpeg", data: Data(repeating: 7, count: bytes))
    try await outbox.add("", to: vyre.ready.threadId, files: [photo])
    #expect(await outbox.send(through: server) { _ in } == .done)
    let left = await outbox.unsent.map(\.state)
    #expect(left.isEmpty, "\(left)")
    let ids = try attached(vyre).first ?? []
    #expect(try ids.map { try size($0, vyre) } == [bytes])
  }
}
