import XCTest

@testable import Vyre

final class StartTests: XCTestCase {
    private func pick(_ json: String) throws -> Assistant? {
        Assistant.of(try JSONDecoder().decode(JSON.self, from: Data(json.utf8)))
    }

    func testTheWordsGoToTheAssistantNotToAnotherAgent() throws {
        let found = try pick(#"{"agents":[{"agentId":"a1","name":"Mira","kind":"agent","role":"Writes"},{"agentId":"a2","name":"Dana's Assistant","kind":"assistant"}]}"#)
        XCTAssertEqual(found?.agentId, "a2")
        XCTAssertEqual(found?.name, "Dana's Assistant")
        XCTAssertEqual(try pick(#"{"agents":[{"agentId":"a3","name":"Old","role":"assistant"}]}"#)?.agentId, "a3")
    }

    func testWithNoAssistantNothingIsPicked() throws {
        XCTAssertNil(try pick(#"{"agents":[{"agentId":"a1","name":"Mira","kind":"agent","role":"assistant"}]}"#))
        XCTAssertNil(try pick(#"{"agents":[]}"#))
    }

    func testTheWordsGoIntoTheOneChatWithTheAssistant() async throws {
        let asked = Asked()
        let chat = try await Assistant(agentId: "a2", name: "A").mainChat { capability, input in
            await asked.note(capability, try JSONDecoder().decode(JSON.self, from: JSONEncoder().encode(input)))
            return try JSONDecoder().decode(JSON.self, from: Data(#"{"thread":{"threadId":"t7"}}"#.utf8))
        }
        XCTAssertEqual(chat, "t7")
        let calls = await asked.calls
        XCTAssertEqual(calls.map(\.0), ["threads.main"])
        XCTAssertEqual(calls.first?.1["agentId"].text, "a2")
        // a real server refuses the call without one
        XCTAssertFalse(calls.first?.1["idempotencyKey"].text.isEmpty ?? true)
    }

    func testAnAnswerWithNoChatOpensNothing() async throws {
        let chat = try await Assistant(agentId: "a2", name: "A").mainChat { _, _ in try JSONDecoder().decode(JSON.self, from: Data("{}".utf8)) }
        XCTAssertNil(chat)
    }
}

private actor Asked {
    private(set) var calls: [(String, JSON)] = []
    func note(_ capability: String, _ input: JSON) { calls.append((capability, input)) }
}
