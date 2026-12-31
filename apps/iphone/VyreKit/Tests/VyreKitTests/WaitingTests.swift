import Foundation
import Testing
@testable import VyreKit

@Suite struct WaitingCards {
  @Test func aQuestionAndAPlanOfARealAgentWaitAboveTheBoxAndAreAnsweredThere() async throws {
    let vyre = try TestVyre()
    let thread = vyre.ready.threadId
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    await session.wake()
    _ = try await first(await session.lines(), "live") { $0 == .live }

    // the agent asks with its own tool, and stops there
    try vyre.script(["tool": ["name": "ask_question", "args": ["threadId": thread, "prompt": "Which green do you like?", "mode": "single", "options": [["key": "a", "label": "Sage", "detail": "soft and quiet"], ["key": "b", "label": "Forest"]], "allowOther": true]]])
    try await session.send("Pick a green", to: thread)
    let asked = try await first(await session.chat(thread), within: 30, "the question") { !Waiting.open($0.rows).isEmpty }
    let question = Waiting.open(asked.rows)
    #expect(question.count == 1)
    let box = try #require(Waiting.box(question, solo: true))
    #expect(box.hint == "Or say it in your own words")
    #expect(Waiting.box(question, solo: false) == nil)
    #expect(Waiting.box(question, others: 1, solo: true) == nil)
    // the same ask is in "Needs you", and names the same block, so it is shown once
    let needs = try await first(await session.look("tasks.needs_you", ["limit": 50]), within: 15, "needs you") { look in
      look.answer?["items"].list.contains { $0["task"]["threadId"].text == thread || $0["task"]["askThreadId"].text == thread } == true
    }
    let task = try #require(needs.answer?["items"].list.first?["task"])
    #expect(task["blocks"].list.first?["data"]["blockId"].text == box.id)

    // words in the box are the answer
    try vyre.script(["text": "Olive it is."])
    let typed = try #require(box.typed("Something like olive"))
    try await session.ask(typed.call, typed.input)
    let answered = try await first(await session.chat(thread), within: 30, "answered") { Waiting.open($0.rows).isEmpty && $0.texts.contains("Olive it is.") }
    let one = answered.rows.compactMap { row -> Answered? in
      guard case .saved(let message) = row else { return nil }
      return (message.blocks ?? []).compactMap(\.question).first.flatMap { Answered($0) }
    }
    #expect(one == [Answered(yes: true, said: "Something like olive", about: "Which green do you like?")])
    // the server also writes the answer as the person's own message, for the agent: the card's one line says it already
    let echoes = Answered.echoes(answered.rows)
    let hidden = answered.rows.compactMap { row -> String? in
      guard case .saved(let message) = row, echoes.contains(message.messageId) else { return nil }
      return message.body
    }
    #expect(hidden == ["Answered: Something like olive"])

    // a plan: "Change it" sends the words back with it
    try vyre.script(["tool": ["name": "plan_propose", "args": ["threadId": thread, "title": "Paint the shop", "steps": [["text": "Buy paint"], ["text": "Paint the front"]]]]])
    try await session.send("Plan it", to: thread)
    let planned = try await first(await session.chat(thread), within: 30, "the plan") { !Waiting.open($0.rows).isEmpty }
    let plan = try #require(Waiting.box(Waiting.open(planned.rows), solo: true))
    #expect(plan.hint == "Or say what to change")
    try vyre.script(["text": "I will change it."])
    let change = try #require(plan.typed("Paint the back too"))
    #expect(change.call == "chat.plan.reject")
    try await session.ask(change.call, change.input)
    _ = try await first(await session.chat(thread), within: 30, "sent back") { Waiting.open($0.rows).isEmpty }
    await session.end()
  }

  @Test func theWordsOnTheButtons() {
    #expect(Waiting.send(0) == "Pick at least one")
    #expect(Waiting.send(1) == "Use this one")
    #expect(Waiting.send(3) == "Use these 3")
  }
}
