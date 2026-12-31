import Foundation
import Testing

@testable import VyreKit

struct StepsTests {
  private func message(_ extra: String, id: String = "m1", seq: Int = 1, by: String = "agent", body: String = "") throws -> Message {
    let text = """
      {"messageId":"\(id)","threadId":"t","threadSeq":\(seq),"author":{"kind":"\(by)","id":"a"},"kind":"agent","body":"\(body)","createdAt":1\(extra)}
      """
    return try JSONDecoder().decode(Message.self, from: Data(text.utf8))
  }

  private func failed(_ code: String, turn: String = "trn", more: String = "") -> String {
    #","blocks":[{"id":"b-\#(turn)","type":"turn_status","v":1,"data":{"state":"failed","turnId":"\#(turn)","code":"\#(code)"\#(more)}}]"#
  }

  private func ending(_ message: Message) throws -> Ending? {
    Ending(try #require(message.blocks?.first), me: "me", name: { $0 == "dana" ? "Dana" : nil }, clock: { _ in "9:41" })
  }

  @Test func stepsAreReadAndABadOneIsLeftOut() throws {
    let read = try message(#","steps":[{"id":"1","say":"Read a page","state":"done","kind":"tool","ms":1200},{"id":7},{"id":"2","say":"Ran a command","state":"done","ms":800}]"#)
    #expect(read.steps?.map(\.say) == ["Read a page", "Ran a command"])
    #expect(StepWords.done(read.steps ?? []) == "2 steps in 2 seconds")
    #expect(try JSONDecoder().decode(Message.self, from: JSONEncoder().encode(read)) == read)
  }

  @Test func theLineSaysWhatRunsNow() {
    let done = Step(id: "1", say: "Read a page", state: "done")
    #expect(StepWords.now([]) == nil)
    #expect(StepWords.now([done, Step(id: "2", say: "Reading files", state: "running", more: "prices")]) == "Reading files prices")
    #expect(StepWords.now([done]) == "Read a page")
    #expect(StepWords.done([done]) == "Read a page")
  }

  @Test func whatTheStepsSayIsNotKeptTwice() throws {
    let read = try message(#","blocks":[{"id":"1","type":"tool_call","data":{"input":"long"}},{"id":"2","type":"link_card","data":{"target":{"type":"file","id":"f1"},"title":"Plan"}}]"#)
    #expect(read.blocks?.map(\.type) == ["link_card"])
    #expect(read.files == [Made(id: "f1", title: "Plan")])
  }

  @Test func stoppedWorkKeepsTheNumberOfItsSteps() throws {
    #expect(try message(#","blocks":[{"id":"1","type":"tool_steps","data":{"calls":36,"results":35}}]"#).stepCount == 36)
    #expect(try message("").stepCount == 0)
  }

  @Test func aFileThatIsClosedToThisPersonIsNotOffered() throws {
    let shut = try message(#","blocks":[{"id":"2","type":"link_card","data":{"target":{"type":"file","id":"f1"},"title":"Plan","reach":"none"}}]"#)
    #expect(shut.files.isEmpty)
  }

  @Test func anEndIsSaidInWords() throws {
    guard case .failed(let known) = try ending(message(failed("engine.device_off"))) else { return #expect(Bool(false)) }
    #expect(known.words == "Your computer is off, so this did not run." && known.turnId == "trn" && !known.account)
    guard case .failed(let new) = try ending(message(failed("something.new"))) else { return #expect(Bool(false)) }
    #expect(new.words == "This answer did not finish." && new.turnId == "trn")
    guard case .failed(let none) = try ending(message(failed("no_account"))) else { return #expect(Bool(false)) }
    #expect(none.turnId == nil && none.account)
    #expect(try ending(message(failed("provider.rate_limited", more: #","waits":1000"#)))
      == .waits("Your AI account reached its usage limit. This goes on by itself at 9:41.", turnId: "trn"))
  }

  @Test func aStopSaysWhoStoppedIt() throws {
    func stop(_ who: String) throws -> Ending? {
      try ending(message(#","blocks":[{"id":"1","type":"turn_status","data":{"state":"cancelled","reason":"stop","stoppedBy":{"kind":"person","id":"\#(who)"}}}]"#))
    }
    #expect(try stop("me") == .line("You stopped this. The steps so far are kept."))
    #expect(try stop("dana") == .line("Stopped by Dana. The steps so far are kept."))
    #expect(try stop("nobody") == .line("Stopped. The steps so far are kept."))
  }

  @Test func aNewerAnswerTakesThePlaceOfAFailure() throws {
    let bad = try message(failed("x", turn: "1"), id: "m1", seq: 1)
    let good = try message("", id: "m2", seq: 2, body: "Done")
    let word = try message("", id: "m3", seq: 2, by: "person", body: "And now?")
    #expect(Overtaken([bad, good]).gone == ["b-1"])
    #expect(Overtaken([bad, word]) == Overtaken([]))
    #expect(Overtaken([bad, word, good]).past == ["b-1"])
    let again = try message(failed("x", turn: "2", more: #","retryOf":"1""#), id: "m4", seq: 3)
    #expect(Overtaken([bad, word, again]).gone == ["b-1"])
  }
}
