import XCTest

/// Against a real Vyre: sign in, open a chat, send, and watch the agent answer.
/// Skipped unless a server is named: TEST_RUNNER_VYRE_SERVER, _USER, _PASSWORD and _ANSWER (words the agent's answer holds).
final class LiveTests: XCTestCase {
    @MainActor
    func testSignInOpenAChatSendAndReadTheAnswer() throws {
        let env = ProcessInfo.processInfo.environment
        guard let server = env["VYRE_SERVER"], let user = env["VYRE_USER"], let password = env["VYRE_PASSWORD"], let answer = env["VYRE_ANSWER"]
        else { throw XCTSkip("no server named") }
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()
        XCTAssertTrue(app.textFields["Address"].waitForExistence(timeout: 30))
        for (field, words) in [(app.textFields["Address"], server), (app.textFields["Username"], user), (app.secureTextFields["Password"], password)] {
            field.tap()
            field.typeText(words)
        }
        app.buttons["Sign in"].tap()
        // iOS offers to save the password, in a sheet over the app. It is the system asking, not Vyre.
        let notNow = app.buttons["Not Now"]
        if notNow.waitForExistence(timeout: 15) {
            // a press while the sheet still slides in is lost
            for _ in 0..<5 where notNow.exists {
                if notNow.isHittable { notNow.tap() }
                _ = notNow.waitForNonExistence(timeout: 2)
            }
        }

        let chat = app.staticTexts["Hello"].firstMatch
        XCTAssertTrue(chat.waitForExistence(timeout: 60), "the chat list did not come")
        keep(app, "live-1-list")
        // the system's sheet may still be sliding away
        let free = expectation(for: NSPredicate(format: "isHittable == true"), evaluatedWith: chat)
        wait(for: [free], timeout: 20)
        chat.tap()

        let box = app.descendants(matching: .any)["Message the team"].firstMatch
        XCTAssertTrue(box.waitForExistence(timeout: 30))
        box.tap()
        keep(app, "live-2-tapped")
        box.typeText("Say hello to the phone")
        app.buttons["Send"].tap()

        let said = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", answer)).firstMatch
        XCTAssertTrue(said.waitForExistence(timeout: 90), "no answer on the screen")
        keep(app, "live-3-answer")

        // what is sent from Home starts a chat of its own, every time
        for (words, other) in [("Pears for breakfast", "Say hello to the phone"), ("Plums for supper", "Pears for breakfast")] {
            app.navigationBars.buttons.firstMatch.tap()
            let start = app.descendants(matching: .any)["Ask or start anything"].firstMatch
            XCTAssertTrue(start.waitForExistence(timeout: 30))
            start.tap()
            start.typeText(words)
            app.buttons["Send"].tap()
            XCTAssertTrue(app.descendants(matching: .any)["Message the team"].firstMatch.waitForExistence(timeout: 30), "no chat opened")
            let mine = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
            XCTAssertTrue(mine.waitForExistence(timeout: 30), "the words are not in the chat")
            XCTAssertTrue(said.waitForExistence(timeout: 90), "no answer in the new chat")
            let old = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", other))
            XCTAssertEqual(old.count, 0, "the old chat was opened")
            keep(app, "live-4-" + words.prefix(5))
        }
    }

    @MainActor
    private func keep(_ app: XCUIApplication, _ name: String) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }
}
