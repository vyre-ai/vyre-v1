import Foundation
import Testing
@testable import VyreKit

private func frame(_ kind: String, _ at: Int? = nil, _ text: String? = nil, messageId: String? = nil) -> TurnFrame {
  TurnFrame(turn: "t1", delta: .init(kind: kind, threadId: "thr_1", agentId: "agt_1", text: text, at: at, triggerId: nil, messageId: messageId))
}
private let t0 = Date(timeIntervalSince1970: 1000)

@Test func piecesCountAsTheServerCounts() {
  var turns = Turns()
  _ = turns.hear(frame("start"), at: t0)
  // a flag is four units and one letter for Swift
  #expect(turns.hear(frame("delta", 0, "Hi 🇹🇭"), at: t0) == nil)
  #expect(turns.hear(frame("delta", 7, " there"), at: t0) == nil)
  #expect(turns.all[0].text == "Hi 🇹🇭 there")
  // the same piece again, and one that overlaps
  _ = turns.hear(frame("delta", 7, " there"), at: t0)
  _ = turns.hear(frame("delta", 10, "ere!"), at: t0)
  #expect(turns.all[0].text == "Hi 🇹🇭 there!".replacingOccurrences(of: "there!", with: "there!"))
}

@Test func aMissedBeginningIsAskedForOnceAndFilledIn() throws {
  var turns = Turns()
  #expect(turns.hear(frame("delta", 6, "world"), at: t0) == "thr_1")
  #expect(turns.hear(frame("delta", 11, "!"), at: t0) == nil)
  #expect(turns.all[0].text == "")
  let now = try JSONDecoder().decode(WritingNow.self, from: Data(#"{"turns":[{"turnId":"t1","agentId":"agt_1","text":"Hello wo"}]}"#.utf8))
  turns.fill("thr_1", now, askedAt: t0, at: t0)
  #expect(turns.all[0].text == "Hello world!")
}

@Test func aFinishedAnswerStaysUntilItsMessageIsThere() {
  var turns = Turns()
  _ = turns.hear(frame("delta", 0, "Done"), at: t0)
  _ = turns.hear(frame("final", messageId: "msg_1"), at: t0)
  turns.settle(["msg_0"], askedAt: t0)
  #expect(turns.all.count == 1)
  turns.settle(["msg_0", "msg_1"], askedAt: t0)
  #expect(turns.all.isEmpty)
}

@Test func anAnswerThatIsOverIsNotLeftHanging() throws {
  var turns = Turns()
  _ = turns.hear(frame("delta", 0, "Half"), at: t0)
  let none = try JSONDecoder().decode(WritingNow.self, from: Data(#"{"turns":[]}"#.utf8))
  // it was heard of after the question was asked: the answer is older than it
  turns.fill("thr_1", none, askedAt: t0.addingTimeInterval(-1), at: t0)
  #expect(turns.all.count == 1)
  turns.fill("thr_1", none, askedAt: t0.addingTimeInterval(1), at: t0)
  #expect(turns.all.isEmpty)
  _ = turns.hear(frame("delta", 0, "x"), at: t0)
  _ = turns.hear(frame("final"), at: t0)
  #expect(turns.all.isEmpty)
}

private func message(_ seq: Int, _ body: String = "m") -> Message {
  .init(messageId: "msg_\(seq)", threadId: "thr_1", threadSeq: seq, author: .init(kind: "person", id: "usr_1"), kind: "text", body: body, createdAt: 0)
}

@Test func theNewestPageReplacesWhatItCoversAndLeavesNoHole() {
  var saved = Saved(messages: (1...10).map { message($0) }, hasOlder: false)
  // 7 was deleted, 8 changed, 11 is new
  saved.newest(.init(messages: [message(6), message(8, "new"), message(9), message(10), message(11)], hasMore: true))
  #expect(saved.messages.map(\.threadSeq) == [1, 2, 3, 4, 5, 6, 8, 9, 10, 11])
  #expect(saved.messages[6].body == "new")
  #expect(!saved.hasOlder)
  // far ahead: what is between is not known, so the old part goes
  saved.newest(.init(messages: [message(40), message(41)], hasMore: true))
  #expect(saved.messages.map(\.threadSeq) == [40, 41])
  #expect(saved.hasOlder)
}

@Test func aNewStepIsAskedForAndShown() throws {
  var turns = Turns()
  _ = turns.hear(frame("start"), at: t0)
  #expect(turns.hear(frame("steps"), at: t0) == "thr_1")
  let now = try JSONDecoder().decode(
    WritingNow.self, from: Data(#"{"turns":[{"turnId":"t1","agentId":"agt_1","text":"","steps":[{"id":"1","say":"Reading files","state":"running"}]}]}"#.utf8))
  turns.fill("thr_1", now, askedAt: t0, at: t0)
  #expect(turns.all[0].steps.map(\.say) == ["Reading files"])
}
