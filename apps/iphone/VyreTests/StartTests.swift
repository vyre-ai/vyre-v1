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

    func testStartingAChatCarriesTheKeyTheServerAsksFor() throws {
        let opening = Assistant(agentId: "a2", name: "A").opening(key: "k1")
        let sent = try JSONDecoder().decode(JSON.self, from: JSONEncoder().encode(opening))
        XCTAssertEqual(sent["kind"].text, "chat")
        XCTAssertEqual(sent["agentIds"].list.map(\.text), ["a2"])
        XCTAssertEqual(sent["idempotencyKey"].text, "k1")
    }
}
