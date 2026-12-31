import XCTest

/// Chats between people, one's own messages, and coming back to the app.
final class ChatPeopleLiveTests: LiveCase {
    @MainActor
    func test1AChatWithAPersonHasTheirNameAndSaysWhoReadsIt() async throws {
        let app = try open()
        let mac = try await computer()
        let people = try await mac.call("access/principals/list", ["kind": "person", "limit": 100])["principals"] as? [[String: Any]] ?? []
        let maya = people.first { $0["name"] as? String == "Maya Lind" }?["id"] as? String ?? ""
        // made on a computer, and nobody has written in it: the server lists it, the phone does not
        try await mac.call("threads/start", ["kind": "chat", "agentIds": [String](), "personId": maya, "idempotencyKey": UUID().uuidString])
        app.buttons["Chats"].tap()
        let ilian = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Ilian Petrov,'")).firstMatch
        XCTAssertTrue(ilian.waitForExistence(timeout: 20), "the chat with a person has not their name")
        sleep(3)
        XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'New chat'")).firstMatch.exists, "a chat is called New chat")
        let row = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Maya Lind'")).firstMatch
        XCTAssertFalse(row.exists, "an empty chat is on the list")
        keep(app, "p1-list")

        // from the person's card, and back without a word: still nothing on the list
        message(app, "Maya Lind")
        XCTAssertTrue(app.textFields["Message Maya"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["Maya Lind"].firstMatch.exists)
        back(app)
        sleep(2)
        XCTAssertFalse(row.exists, "an empty chat is on the list")

        message(app, "Maya Lind")
        write(app, "Coffee later?")
        XCTAssertTrue(see(app, "Maya will see this. No agent is in this chat.", 20))
        keep(app, "p1-who-reads")
        back(app)
        XCTAssertTrue(row.waitForExistence(timeout: 20), "the chat is not on the list after its first message")
        row.tap()
        app.buttons["Add an agent"].tap()
        let pia = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Pia,'")).allElementsBoundByIndex.last
        XCTAssertTrue(pia?.waitForExistence(timeout: 10) == true)
        keep(app, "p1-add")
        pia?.tap()
        XCTAssertTrue(app.buttons["Pia and Maya Lind"].waitForExistence(timeout: 20), "the agent is not in the chat")
        XCTAssertFalse(see(app, "No agent is in this chat", 1))
    }

    @MainActor
    func test2OwnMessagesAreChangedAndDeleted() async throws {
        let app = try open()
        chat(app, "Ilian Petrov")
        // somebody else's has neither
        let theirs = app.staticTexts["Lunch at one?"].firstMatch
        XCTAssertTrue(theirs.waitForExistence(timeout: 20))
        theirs.press(forDuration: 1)
        XCTAssertTrue(app.buttons["Reply"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["Edit"].exists || app.buttons["Delete"].exists)
        app.buttons["Copy"].firstMatch.tap()

        let number = Int.random(in: 1000...9999)
        write(app, "Table for \(number)")
        let mine = app.staticTexts["Table for \(number)"].firstMatch
        XCTAssertTrue(see(app, "Ilian will see this", 20))
        // half written, and it comes back after the change
        let box = app.textFields["Message Ilian"]
        box.tap()
        box.typeText("And then")
        mine.press(forDuration: 1)
        app.buttons["Edit"].tap()
        XCTAssertTrue(see(app, "Editing", 5))
        app.typeText(" at the door")
        keep(app, "p2-editing")
        app.buttons["Send"].tap()
        let changed = app.staticTexts["Table for \(number) at the door"].firstMatch
        XCTAssertTrue(changed.waitForExistence(timeout: 15), "the words did not change")
        XCTAssertTrue(app.staticTexts["Edited"].firstMatch.waitForExistence(timeout: 5))
        XCTAssertTrue(wait(5) { app.textFields.matching(NSPredicate(format: "value == 'And then'")).firstMatch.exists }, "what was half written is gone")
        // left without a change
        changed.press(forDuration: 1)
        app.buttons["Edit"].tap()
        app.buttons["Leave it as it was"].tap()
        XCTAssertTrue(wait(5) { app.textFields.matching(NSPredicate(format: "value == 'And then'")).firstMatch.exists })

        changed.press(forDuration: 1)
        app.buttons["Delete"].tap()
        XCTAssertTrue(see(app, "It goes for everyone in this chat.", 5))
        keep(app, "p2-delete")
        app.buttons.matching(NSPredicate(format: "label == 'Delete'")).allElementsBoundByIndex.last { $0.isHittable }?.tap()
        XCTAssertTrue(wait(10) { !changed.exists }, "it is still there")
        // gone on the server too
        let mac = try await computer()
        let lists = try await mac.call("chat/recent", [:])
        let threads = lists.values.compactMap { $0 as? [[String: Any]] }.flatMap { $0 }
        var bodies: [String] = []
        for one in threads where (one["agents"] as? [String])?.isEmpty == true && one["kind"] as? String == "chat" {
            let page = try await mac.call("chat/messages/list", ["threadId": one["threadId"] ?? "", "limit": 50])
            bodies += (page["messages"] as? [[String: Any]] ?? []).compactMap { $0["body"] as? String }
        }
        XCTAssertTrue(bodies.contains("Lunch at one?"))
        XCTAssertFalse(bodies.contains { $0.contains("\(number)") }, "the server still has it")
    }

    /// The line falls each time the app goes away, and is back within a second or two: nobody has to hear of it.
    @MainActor
    func test3TwentyReturnsSayNothing() throws {
        let app = try open()
        chat(app, "Ilian Petrov")
        let box = app.textFields["Message Ilian"]
        XCTAssertTrue(box.waitForExistence(timeout: 20))
        let place = box.frame
        let note = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH \"Can't reach\" OR label BEGINSWITH 'No connection' OR label BEGINSWITH 'Connecting'")).firstMatch
        for turn in 1...20 {
            XCUIDevice.shared.press(.home)
            _ = app.wait(for: .runningBackground, timeout: 5)
            app.activate()
            XCTAssertTrue(app.wait(for: .runningForeground, timeout: 10))
            XCTAssertFalse(note.waitForExistence(timeout: turn % 5 == 0 ? 3 : 0.6), "a note at return \(turn)")
        }
        XCTAssertEqual(box.frame, place, "the box moved")
    }

    @MainActor
    private func message(_ app: XCUIApplication, _ name: String) {
        app.buttons["Search"].firstMatch.tap()
        let field = app.textFields["Chats, people, agents, files"]
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        field.typeText(name)
        let row = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).allElementsBoundByIndex.last ?? app.buttons[name]
        XCTAssertTrue(row.waitForExistence(timeout: 20))
        sleep(1)
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).allElementsBoundByIndex.last?.tap()
        XCTAssertTrue(app.buttons["Message"].waitForExistence(timeout: 10), "no card")
        app.buttons["Message"].tap()
    }

    @MainActor
    private func write(_ app: XCUIApplication, _ words: String) {
        let box = app.textFields.matching(NSPredicate(format: "placeholderValue BEGINSWITH 'Message '")).firstMatch
        XCTAssertTrue(box.waitForExistence(timeout: 10))
        box.tap()
        box.typeText(words)
        app.buttons["Send"].tap()
        XCTAssertTrue(see(app, words, 5))
    }

    @MainActor
    private func computer() async throws -> Computer {
        let env = ProcessInfo.processInfo.environment
        return try await Computer(env["VYRE_SERVER"] ?? "", env["VYRE_USER"] ?? "", env["VYRE_PASSWORD"] ?? "")
    }
}
