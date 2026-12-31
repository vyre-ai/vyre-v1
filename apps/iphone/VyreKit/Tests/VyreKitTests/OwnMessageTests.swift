import Foundation
import Testing
@testable import VyreKit

/// Deleting and changing one's own messages, against a real server.
@Suite(.serialized) struct OwnMessages {
  private func words(_ chat: Chat) -> [String] { chat.rows.compactMap { if case .saved(let one) = $0 { one.body } else { nil } } }

  private func mine(_ session: Session, _ thread: String, _ body: String) async throws -> Message {
    let chat = try await first(await session.chat(thread), "saved: \(body)") { chat in
      chat.rows.contains { if case .saved(let one) = $0 { one.body == body } else { false } }
    }
    return try #require(chat.rows.compactMap { if case .saved(let one) = $0, one.body == body { one } else { nil } }.first)
  }

  @Test func deleteOnceTwiceAndWithoutALine() async throws {
    let vyre = try TestVyre()
    let thread = vyre.ready.threadId
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    await session.wake()
    try vyre.script(["text": "Fine."])
    try await session.send("Goes away", to: thread)
    let message = try await mine(session, thread, "Goes away")
    _ = try await first(await session.chat(thread), "answered") { $0.texts.contains("Fine.") }

    // without a line it leaves, comes back, and the caller hears why
    phone.line.set(.before)
    await #expect(throws: CallError.self) { try await session.delete(message) }
    #expect(try await first(await session.chat(thread), "back") { _ in true }.texts.contains("Goes away"))
    #expect(try vyre.bodies().contains("Goes away"))

    phone.line.set(.none)
    try await session.delete(message)
    #expect(!(try await first(await session.chat(thread), "gone") { _ in true }).texts.contains("Goes away"))
    #expect(!(try vyre.bodies().contains("Goes away")))
    // the same once more is no fault
    try await session.delete(message)
    #expect(!(try await first(await session.chat(thread), "still gone") { _ in true }).texts.contains("Goes away"))
  }

  @Test func itIsGoneBeforeTheServerAnswers() async throws {
    let vyre = try TestVyre()
    let thread = vyre.ready.threadId
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    await session.wake()
    try await session.send("Goes at once", to: thread)
    let message = try await mine(session, thread, "Goes at once")
    phone.line.set(.holds("/v1/chat/delete_message"))
    let work = Task { try await session.delete(message) }
    _ = try await first(await session.chat(thread), "gone at once") { !$0.texts.contains("Goes at once") }
    phone.line.set(.none)
    try await work.value
  }

  @Test func otherWordsForOne() async throws {
    let vyre = try TestVyre()
    let thread = vyre.ready.threadId
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    await session.wake()
    try vyre.script(["text": "Fine."])
    try await session.send("Lunch at one", to: thread)
    let message = try await mine(session, thread, "Lunch at one")
    _ = try await first(await session.chat(thread), "answered") { $0.texts.contains("Fine.") }
    #expect(message.editedAt == nil)

    phone.line.set(.before)
    await #expect(throws: CallError.self) { try await session.edit(message, to: "Lunch at two") }
    phone.line.set(.none)
    try await session.edit(message, to: "Lunch at two")
    let after = try await mine(session, thread, "Lunch at two")
    #expect(after.messageId == message.messageId)
    #expect(after.editedAt != nil)
    #expect(try vyre.bodies().filter { $0.hasPrefix("Lunch") } == ["Lunch at two"])

    // one that is gone meanwhile: the server's words, and nothing comes back
    _ = try vyre.call("chat.delete_message", ["threadId": thread, "messageId": message.messageId])
    await #expect(throws: CallError.self) { try await session.edit(after, to: "Lunch at three") }
    #expect(!(try vyre.bodies().contains { $0.hasPrefix("Lunch") }))
  }

  @Test func somebodyElsesIsRefused() async throws {
    let vyre = try TestVyre()
    let thread = vyre.ready.threadId
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    await session.wake()
    try vyre.script(["text": "Not yours."])
    try await session.send("Say something", to: thread)
    let answer = try await mine(session, thread, "Not yours.")
    await #expect(throws: CallError.self) { try await session.delete(answer) }
    await #expect(throws: CallError.self) { try await session.edit(answer, to: "Mine") }
    #expect(try await first(await session.chat(thread), "stays") { _ in true }.texts.contains("Not yours."))
  }

  /// The agent is still busy with the one before: it reads the new words and never the old ones.
  @Test(arguments: [0, 1.5]) func oneThatTheAgentHasNotReadIsSentAnew(after wait: Double) async throws {
    let vyre = try TestVyre()
    let thread = vyre.ready.threadId
    let phone = Phone(root: vyre.dir.appendingPathComponent("phone"))
    let session = try await phone.signIn(vyre)
    await session.wake()
    try vyre.script(["text": "First answer.", "pieces": ["First ", "answer."], "gapMs": 12000])
    try await session.send("Take your time", to: thread)
    _ = try await first(await session.chat(thread), "it writes") { $0.rows.contains { if case .writing = $0 { true } else { false } } }
    try await session.send("Old words", to: thread)
    let waits = try await mine(session, thread, "Old words")
    try await Task.sleep(for: .seconds(wait))
    if wait > 0 {
      let queue = try await session.ask("engine.queue.list", ["threadId": .string(thread)])
      #expect(queue["items"].list.contains { $0["messageId"].text == waits.messageId }, "the queue names it: \(queue)")
    }
    try await session.edit(waits, to: "New words")
    let after = try await mine(session, thread, "New words")
    #expect(after.messageId != waits.messageId)
    #expect(after.editedAt == nil)
    let bodies = try vyre.bodies()
    #expect(!bodies.contains("Old words"))
    #expect(bodies.filter { $0 == "New words" }.count == 1)
  }
}
