import XCTest

/// One chat, on the real screens of a real Vyre.
final class ChatLiveTests: LiveCase {
    @MainActor
    func test1StepsTableCodeAndHeart() throws {
        let app = try open()
        chat(app, "Colours for the app")
        let steps = app.buttons.matching(NSPredicate(format: "label BEGINSWITH '3 steps'")).firstMatch
        XCTAssertTrue(steps.waitForExistence(timeout: 20), "no line for the steps")
        XCTAssertFalse(app.staticTexts["Read prices.html"].exists, "the steps are not folded")
        steps.tap()
        XCTAssertTrue(app.staticTexts["Read prices.html"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["#fbfbfc"].exists, "no table")
        app.buttons["Copy the code"].tap()
        XCTAssertTrue(app.buttons["Copied"].waitForExistence(timeout: 3))
        keep(app, "c1-steps")
        let heart = app.buttons["Heart"].firstMatch
        let had = heart.isSelected
        heart.tap()
        XCTAssertTrue(wait(12) { app.buttons["Heart"].firstMatch.isSelected != had }, "the heart did not change")
        // a press on the face opens the card
        app.buttons.matching(NSPredicate(format: "label == 'Pia'")).firstMatch.tap()
        XCTAssertTrue(app.buttons["New chat"].waitForExistence(timeout: 10), "the face does not open the card")
    }

    @MainActor
    func test2PicturesAndFiles() throws {
        let app = try open()
        chat(app, "Photo for the home page")
        let picture = app.buttons["Hill at six.png"].firstMatch
        XCTAssertTrue(picture.waitForExistence(timeout: 30), "no picture in the chat")
        XCTAssertTrue(app.buttons["Words for the photo.md"].firstMatch.waitForExistence(timeout: 10))
        XCTAssertTrue(wait(20) { picture.frame.height > 120 }, "the picture is not drawn")
        keep(app, "c2-picture")
        picture.tap()
        let large = app.images["Hill at six.png"]
        XCTAssertTrue(large.waitForExistence(timeout: 15), "the picture does not open")
        let width = large.frame.width
        large.doubleTap()
        XCTAssertTrue(wait(5) { large.frame.width > width * 1.5 }, "two presses do not make it larger")
        app.buttons["Close"].tap()
        XCTAssertTrue(app.buttons["More"].waitForExistence(timeout: 10))
        app.buttons["Words for the photo.md"].firstMatch.tap()
        XCTAssertTrue(see(app, "Evening on the hill", 15), "a text does not open")
    }

    @MainActor
    func test3TheBubbleOpensTheDetails() throws {
        let app = try open()
        chat(app, "Long talk about colours")
        app.buttons["Long talk about colours"].firstMatch.tap()
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Model'")).firstMatch.waitForExistence(timeout: 15))
        XCTAssertTrue(see(app, "Newest 9", 20), "the model has no name")
        keep(app, "c3-details")
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'What it does alone'")).firstMatch.tap()
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Plan,'")).firstMatch.tap()
        XCTAssertTrue(wait(10) { app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Plan,'")).firstMatch.isSelected }, "the way of working did not change")
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Auto,'")).firstMatch.tap()
        XCTAssertTrue(wait(10) { app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Auto,'")).firstMatch.isSelected })
        // the page under the sheet has one too
        let backs = app.buttons.matching(NSPredicate(format: "label == 'Back'"))
        backs.element(boundBy: (0..<backs.count).first { backs.element(boundBy: $0).isHittable } ?? 0).tap()
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Search in this chat'")).firstMatch.tap()
        let field = app.textFields["Search in this chat"]
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        field.typeText("petrol")
        let hit = app.buttons.matching(NSPredicate(format: "label CONTAINS 'The door must be petrol green'")).firstMatch
        XCTAssertTrue(hit.waitForExistence(timeout: 20), "an old message is not found")
        hit.tap()
        let words = app.staticTexts["The door must be petrol green."].firstMatch
        // while the chat still moves the system can not say where the words are
        XCTAssertTrue(words.waitForExistence(timeout: 20))
        sleep(2)
        XCTAssertTrue(wait(20) { words.exists && words.isHittable }, "the chat does not go to it")
        XCTAssertTrue(app.staticTexts["Colour note 4"].isHittable)
        keep(app, "c3-place")
    }

    @MainActor
    func test4AFailureIsSaidAndTriedAgain() throws {
        let app = try open()
        start(app, "break once \(Int(Date().timeIntervalSince1970 * 1000))")
        XCTAssertTrue(see(app, "This answer did not finish.", 40), "a failure is not said")
        keep(app, "c4-failed")
        // the stand-in fails for 25 seconds
        sleep(25)
        app.buttons["Try again"].tap()
        XCTAssertTrue(see(app, "The second try worked.", 40), "trying again does nothing")
        XCTAssertTrue(wait(10) { !app.staticTexts["This answer did not finish."].exists }, "the old failure still stands there")
        keep(app, "c4-again")
    }

    @MainActor
    func test5WorkIsSeenAndStopped() throws {
        let app = try open()
        start(app, "work 120")
        let stop = app.buttons["Stop"]
        XCTAssertTrue(stop.waitForExistence(timeout: 30), "nothing to stop")
        XCTAssertTrue(app.buttons["Speak"].exists, "no microphone while it works")
        XCTAssertTrue(wait(30) { app.buttons.matching(NSPredicate(format: "label CONTAINS ' is '")).firstMatch.exists }, "the bubble does not say what goes on")
        keep(app, "c5-working")
        stop.tap()
        XCTAssertTrue(see(app, "You stopped this.", 30), "the stop is not said")
        XCTAssertTrue(wait(10) { !stop.exists })
        keep(app, "c5-stopped")
    }

    @MainActor
    func test6AReplyAndTheMenu() throws {
        let app = try open()
        let name = "Plums \(Int.random(in: 100...999))"
        start(app, name)
        let said = app.staticTexts[answer].firstMatch
        XCTAssertTrue(said.waitForExistence(timeout: 60))
        XCTAssertTrue(wait(20) { app.buttons["Copy"].exists }, "the answer has no buttons")
        said.press(forDuration: 1)
        app.buttons["Reply"].tap()
        XCTAssertTrue(app.buttons["Do not reply to this"].waitForExistence(timeout: 5))
        app.typeText("And pears?")
        app.buttons["Send"].tap()
        XCTAssertTrue(see(app, "And pears?", 5))
        XCTAssertTrue(wait(10) { !app.buttons["Do not reply to this"].exists })
        keep(app, "c6-reply")
        app.buttons["More"].tap()
        app.buttons["Rename"].tap()
        let field = app.alerts.textFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        type(field, "Fruit \(name)")
        app.alerts.buttons["Save"].tap()
        XCTAssertTrue(app.buttons["Fruit \(name)"].waitForExistence(timeout: 20), "the name did not change")
        app.buttons["More"].tap()
        app.buttons["Archive"].tap()
        XCTAssertTrue(app.buttons["Undo"].waitForExistence(timeout: 15))
        app.buttons["Undo"].tap()
        app.buttons["Chats"].tap()
        let row = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Fruit \(name)")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 20), "the chat did not come back")
        row.tap()
        app.buttons["More"].tap()
        app.buttons["Mute"].tap()
        app.buttons["For a day"].tap()
        XCTAssertTrue(see(app, "Its answers stay quiet", 10))
        app.buttons["More"].tap()
        XCTAssertTrue(app.buttons["Stop muting"].waitForExistence(timeout: 10), "the server did not keep it")
        app.buttons["Stop muting"].tap()
        XCTAssertTrue(see(app, "Its answers reach you again", 10))
        app.buttons["More"].tap()
        app.buttons["Delete chat"].tap()
        app.buttons.matching(NSPredicate(format: "label == 'Delete chat'")).allElementsBoundByIndex.last { $0.isHittable }?.tap()
        XCTAssertTrue(app.buttons["Undo"].waitForExistence(timeout: 15), "not deleted")
        XCTAssertTrue(wait(10) { !row.exists }, "it still stands on the list")
        app.buttons["Undo"].tap()
        XCTAssertTrue(row.waitForExistence(timeout: 20), "Undo did not bring it back")
    }

    @MainActor
    func test7AJobIsStoppedFromItsComputer() throws {
        let app = try open()
        start(app, "work 240")
        XCTAssertTrue(app.buttons["Stop"].waitForExistence(timeout: 30))
        let box = app.textFields.matching(NSPredicate(format: "placeholderValue BEGINSWITH 'Message '")).firstMatch
        let agent = (box.placeholderValue ?? "").replacingOccurrences(of: "Message ", with: "")
        XCTAssertTrue(app.buttons[agent].firstMatch.waitForExistence(timeout: 10), "a chat without a title has the name of its agent")
        back(app)
        app.buttons["You"].firstMatch.tap()
        app.buttons["Compute Manager"].tap()
        // it has no title before its first answer, so it has the agent's name
        let job = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "\(agent), Your chat")).firstMatch
        for _ in 0..<4 where !(job.waitForExistence(timeout: 6) && job.isHittable) { app.swipeUp() }
        job.tap()
        XCTAssertTrue(app.buttons["Open the chat"].waitForExistence(timeout: 10))
        keep(app, "c7-job")
        app.buttons["Stop"].tap()
        XCTAssertTrue(see(app, "Stopped. What it did is in the chat.", 10))
        XCTAssertTrue(wait(20) { !job.exists }, "it still stands on the computer")
    }

    /// An agent that asked something stands still: the chat says for whom it waits, and nothing moves or counts.
    @MainActor
    func test8AnAgentWaitsForAPerson() async throws {
        let app = try open()
        let env = ProcessInfo.processInfo.environment
        let mac = try await Computer(env["VYRE_SERVER"] ?? "", env["VYRE_USER"] ?? "", env["VYRE_PASSWORD"] ?? "")
        let agents = try await mac.call("agents/list", ["limit": 100])["agents"] as? [[String: Any]] ?? []
        guard let agent = agents.first(where: { $0["name"] as? String == "Pia" })?["agentId"] as? String else { return XCTFail("no agent") }
        let title = "Door \(Int.random(in: 1000...9999))"
        let made = try await mac.call("threads/start", ["kind": "chat", "agentIds": [agent], "title": title, "idempotencyKey": UUID().uuidString])
        let chat = (made["thread"] as? [String: Any])?["threadId"] as? String ?? ""
        try await mac.call("engine/placement/set", ["threadId": chat, "target": "space"])
        let row = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", title)).firstMatch
        app.buttons["Chats"].tap()
        guard row.waitForExistence(timeout: 20) else { return XCTFail("the chat is not on the list") }
        row.tap()
        func tool(_ name: String, _ input: [String: Any]) async throws {
            let json = String(decoding: try JSONSerialization.data(withJSONObject: input.merging(["threadId": chat]) { $1 }), as: UTF8.self)
            for words in ["tool tool_search {\"query\":\"\(name)\"}", "tool \(name) \(json)"] {
                try await mac.call("chat/post", ["threadId": chat, "body": words, "mentions": [["kind": "agent", "id": agent]], "idempotencyKey": UUID().uuidString])
                sleep(5)
            }
        }
        try await tool("ask_question", ["prompt": "Which colour should the door have?", "mode": "single", "options": [["key": "a", "label": "Petrol"], ["key": "b", "label": "Sand"]]])
        let line = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'waits for you'")).firstMatch
        XCTAssertTrue(line.waitForExistence(timeout: 20), "nothing says that it waits")
        app.buttons["Petrol"].tap()
        XCTAssertTrue(app.buttons["Answer"].wait(for: \.isEnabled, toEqual: true, timeout: 5))
        keep(app, "c8-question")
        app.buttons["Answer"].tap()
        XCTAssertTrue(wait(20) { !line.exists }, "it still says that it waits after the answer")
        XCTAssertFalse(app.buttons["Answer"].exists)
        let work = try await mac.call("engine/work/view", ["threadId": chat])
        XCTAssertFalse((work["missing"] as? [[String: Any]] ?? []).contains { $0["kind"] as? String == "question" }, "the server has no answer")

        try await tool("plan_propose", ["title": "Paint the door", "steps": [["text": "Take off the handle"], ["text": "Paint it", "detail": "Two coats, a day apart"]]])
        XCTAssertTrue(app.buttons["Go ahead"].waitForExistence(timeout: 20), "the plan is not there")
        keep(app, "c8-plan")
        app.buttons["Go ahead"].tap()
        XCTAssertTrue(wait(20) { !app.buttons["Go ahead"].exists })
        XCTAssertTrue(wait(10) { !line.exists }, "it still says that it waits while it goes on")
        keep(app, "c8-agreed")
    }
}
