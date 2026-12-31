import Foundation
import Testing
#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif
@testable import VyreKit

/// The server of the other tests is one person's own, so the answers of a Space with several people are written down here as it gave them.
@Suite struct EmptyChats {
  @Test func aChatNobodyWroteInIsNotListed() async throws {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("vyrekit-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: folder) }
    let server = Written()
    let account = Account(address: ServerAddress("http://127.0.0.1:1")!, spaceId: "spc", personId: "usr_me", name: "Dana Reyes", deviceId: "dev")
    let session = try Session(
      account: account, token: "t", folder: folder, transport: server, sockets: TestSockets(), appVersion: "1.0.0")
    let list = try await first(await session.chatList(), "the list") { _ in true }
    // the two empty ones are left out, a sealed chat with words but no preview stays, and so does one whose question got no answer
    #expect(list.today.map(\.threadId) == ["thr_said", "thr_unclear", "thr_titled"])
    // what is known is not asked again
    let asked = server.asked.count
    #expect(asked == 4)
  }
}

private final class Written: Transport, @unchecked Sendable {
  private let lock = NSLock()
  private var threads: [String] = []
  var asked: [String] { lock.withLock { threads } }

  private static let recent = """
    {"data":{"starred":[],"today":[
      {"threadId":"thr_empty","kind":"chat","title":"New chat","agents":[],"unread":0,"working":false,"starred":false,"lastAt":1,"people":["usr_maya"]},
      {"threadId":"thr_said","kind":"chat","title":"New chat","agents":[],"unread":0,"working":false,"starred":false,"lastAt":2,"people":["usr_ilian"]},
      {"threadId":"thr_unclear","kind":"chat","title":"New chat","agents":["agt_1"],"unread":0,"working":false,"starred":false,"lastAt":3,"people":["usr_ilian"]},
      {"threadId":"thr_renamed","kind":"chat","title":"Lunch","agents":[],"unread":0,"working":false,"starred":false,"lastAt":4,"people":["usr_omar"]},
      {"threadId":"thr_titled","kind":"chat","title":"Prices page","agents":["agt_1"],"unread":0,"working":false,"starred":false,"lastAt":5,"people":[]}
    ],"yesterday":[],"earlier":[],"archived":[],"nextUnread":null}}
    """

  func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
    let path = request.url?.path ?? ""
    let body = String(decoding: request.httpBody ?? Data(), as: UTF8.self)
    let words: String
    if path == "/v1/chat/recent" {
      words = Self.recent
    } else {
      let id = ["thr_empty", "thr_said", "thr_unclear", "thr_renamed"].first { body.contains($0) } ?? ""
      lock.withLock { threads.append(id) }
      if id == "thr_unclear" { throw URLError(.networkConnectionLost) }
      let last = id == "thr_said" ? #","replyCount":1,"lastMessageAt":2"# : #","replyCount":0"#
      words = #"{"data":{"thread":{"threadId":"\#(id)","kind":"chat","members":[],"agents":[],"createdAt":1\#(last)}}}"#
    }
    return (Data(words.utf8), HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
  }
}
