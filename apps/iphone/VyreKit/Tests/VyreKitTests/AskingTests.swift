import Foundation
import Testing
@testable import VyreKit

@Suite struct AskingTests {
  private func part(_ type: String, _ data: String, _ state: String = "waiting") throws -> Part {
    try JSONDecoder().decode(Part.self, from: Data(#"{"id":"blk_1","type":"\#(type)","state":"\#(state)","data":\#(data)}"#.utf8))
  }

  @Test func oneOfTwo() throws {
    let q = try #require(try part("question", #"{"threadId":"thr_1","prompt":"Which?","mode":"single","options":[{"key":"a","label":"Petrol"},{"key":"b","label":"Sand"}],"allowOther":false}"#).question)
    #expect(q.open && !q.words && !q.several && !q.onComputer && q.given.isEmpty)
    #expect(q.answer([], "words nobody asked for") == nil)
    #expect(q.answer(["b"], "") == .object(["keys": .array([.string("b")]), "text": .string("")]))
  }

  @Test func ownWordsAndSeveral() throws {
    let q = try #require(try part("question", #"{"threadId":"thr_1","prompt":"Which?","mode":"multi","options":[{"key":"a","label":"A"}],"allowOther":true}"#).question)
    #expect(q.answer(["a"], " blue ") == .object(["keys": .array([.string("a")]), "text": .string("blue")]))
    let free = try #require(try part("question", #"{"threadId":"thr_1","prompt":"What?","mode":"free"}"#).question)
    #expect(free.answer([], "  ") == nil)
    #expect(free.answer([], "This") == .object(["keys": .array([]), "text": .string("This")]))
  }

  @Test func whatIsOverIsOver() throws {
    let q = try #require(try part("question", #"{"threadId":"thr_1","prompt":"Which?","mode":"multi","options":[{"key":"a","label":"A"}],"answer":["a",{"other":"blue"}]}"#, "done").question)
    #expect(!q.open)
    #expect(q.given == ["A", "blue"])
    #expect(try part("question", #"{"threadId":"thr_1","prompt":"Which?","mode":"free","withdrawn":true}"#, "done").question?.open == false)
  }

  @Test func whatNeedsAComputer() throws {
    #expect(try part("question", #"{"threadId":"thr_1","prompt":"Sign in","mode":"single","options":[{"key":"d","label":"Done"}],"card":{"kind":"signin"}}"#).question?.onComputer == true)
  }

  @Test func aPlan() throws {
    let plan = try #require(try part("plan", #"{"threadId":"thr_1","planId":"pln_1","title":"Move","steps":[{"stepId":"s","text":"Pack","detail":"Boxes"}],"state":"proposed"}"#).plan)
    #expect(plan.open && plan.steps == [.init(text: "Pack", detail: "Boxes")] && plan.file == nil)
  }
}
