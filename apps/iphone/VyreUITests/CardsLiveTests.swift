import XCTest

/// The cards above the message box, against a real Vyre whose agent asks with its own tools.
/// The server is set up with the answers in this order: a question with one choice, a question with several, two plans, a slow answer.
/// TEST_RUNNER_VYRE_THREAD names the chat "Hello".
final class CardsLiveTests: LiveCase {
    @MainActor
    func testQuestionsPlansAndYesAreAnsweredAboveTheBox() async throws {
        let app = try open()
        guard let thread = ProcessInfo.processInfo.environment["VYRE_THREAD"] else { throw XCTSkip("no chat named") }
        chat(app, "Hello")
        let box = app.textViews.firstMatch.exists ? app.textViews.firstMatch : app.textFields.firstMatch

        // one choice: one press answers
        write(app, "Which green?")
        XCTAssertTrue(see(app, "Which green for the shop front?", 8), "no card")
        XCTAssertTrue(see(app, "Or say it in your own words", 3) || box.placeholderValue == "Or say it in your own words", "the box does not say it takes the answer")
        keep(app, "c1-question")
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Sage'")).firstMatch.tap()
        XCTAssertTrue(see(app, "Sage it is.", 20), "the agent did not go on")
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Forest'")).firstMatch.waitForNonExistence(timeout: 5), "the card stayed")
        keep(app, "c2-answered")

        // several
        write(app, "Which days?")
        XCTAssertTrue(see(app, "Which days can the painter come?", 8))
        XCTAssertFalse(app.buttons["Pick at least one"].isEnabled)
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Monday'")).firstMatch.tap()
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Friday'")).firstMatch.tap()
        keep(app, "c3-several")
        app.buttons["Use these 2"].tap()
        XCTAssertTrue(see(app, "I told the painter.", 20))

        // a plan, sent back with words from the box
        write(app, "Plan it")
        XCTAssertTrue(see(app, "Paint the shop front", 8))
        keep(app, "c4-plan")
        app.buttons["Change it"].tap()
        XCTAssertTrue(wait(5) { app.keyboards.firstMatch.exists }, "the box did not take the words")
        keep(app, "c5-change")
        app.typeText("Paint the back too")
        app.buttons["Send"].tap()
        // the agent hears it and comes back with a new plan
        XCTAssertTrue(see(app, "Paint the front and the back", 20))
        XCTAssertTrue(see(app, "Sent back", 5))
        app.buttons["Go ahead"].tap()
        XCTAssertTrue(see(app, "Started.", 20))
        XCTAssertTrue(see(app, "Agreed", 5))
        keep(app, "c6-agreed")

        // a yes the agent asks for with its own tool
        write(app, "Ask me")
        XCTAssertTrue(see(app, "Send the note to the printer?", 8), "the card did not come at once")
        keep(app, "c7-yes")
        app.buttons["Don't allow"].tap()
        XCTAssertTrue(see(app, "Denied", 8))
        XCTAssertTrue(app.buttons["Don't allow"].waitForNonExistence(timeout: 5))
        keep(app, "c8-denied")

        // what it does, while it does it
        write(app, "Slow one")
        let thinking = app.buttons["thinking"].firstMatch
        XCTAssertTrue(thinking.waitForExistence(timeout: 8), "nothing says it works")
        keep(app, "c9-thinking")
        thinking.tap()
        keep(app, "c10-steps")
        app.swipeDown(velocity: .fast)
        XCTAssertTrue(see(app, "All done.", 40))
        // the yes or no line stays where it was said, above what came after it
        let denied = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Denied'")).firstMatch
        let later = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Slow one'")).firstMatch
        if denied.exists, later.exists { XCTAssertLessThan(denied.frame.minY, later.frame.minY, "the No line moved below the newer message") } else { XCTFail("the No line or the newer message is gone") }

        // the name, changed in the panel
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Hello'")).firstMatch.tap()
        let rename = app.buttons["Rename"]
        XCTAssertTrue(rename.waitForExistence(timeout: 10))
        rename.tap()
        let field = app.textFields["Chat name"]
        type(field, "Shop colours\n")
        keep(app, "c11-panel")
        app.swipeDown(velocity: .fast)
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Shop colours'")).firstMatch.waitForExistence(timeout: 20), "the name did not change")
        keep(app, "c12-renamed")
    }

    @MainActor
    private func write(_ app: XCUIApplication, _ words: String) {
        let box = app.textFields.firstMatch.exists ? app.textFields.firstMatch : app.textViews.firstMatch
        XCTAssertTrue(box.waitForExistence(timeout: 10))
        box.tap()
        box.typeText(words)
        app.buttons["Send"].tap()
    }
}
