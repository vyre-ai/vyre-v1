import Foundation
import Testing

@testable import VyreKit

#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif

/// Answers every call with the same words, as a server that cut a text in the middle of an emoji would.
private struct Says: Transport {
  let text: String
  func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
    (Data(text.utf8), HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
  }
}

struct HalfLettersTests {
  private func read(_ answer: String) async throws -> [String] {
    struct None: Encodable {}
    let server = Server(address: try #require(ServerAddress("http://127.0.0.1:1")), transport: Says(text: answer))
    let out: [String] = try await server.call("tasks.needs_you", None())
    return out
  }

  @Test func oneBrokenLetterDoesNotHideTheWholeAnswer() async throws {
    let got = try await read(#"{"data":["cut \ud83d…","fine","\udc00 alone","whole \ud83d\ude00","written \\ud83d","\ud83d\ud83d\ude00"]}"#)
    #expect(got == ["cut \u{FFFD}…", "fine", "\u{FFFD} alone", "whole 😀", #"written \ud83d"#, "\u{FFFD}😀"])
  }
}
