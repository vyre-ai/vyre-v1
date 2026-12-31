import XCTest

/// Two Spaces signed in at once. The second one is named by TEST_RUNNER_VYRE_SERVER2 and _SPACE2; the same person is in both.
final class SpacesLiveTests: LiveCase {
    @MainActor
    func testTwoSpacesStayApart() throws {
        let env = ProcessInfo.processInfo.environment
        guard let server = env["VYRE_SERVER2"], let second = env["VYRE_SPACE2"] else { throw XCTSkip("no second server named") }
        let app = try open()
        XCTAssertTrue(home(app, of: "Acme"))
        // with one Space there is no list to open
        XCTAssertFalse(app.buttons["Vyre, Acme"].exists)
        app.buttons["You"].firstMatch.tap()
        app.buttons["Sign in to another Space"].tap()
        XCTAssertTrue(app.buttons["Type it instead"].waitForExistence(timeout: 10))
        signIn(app, server, env["VYRE_USER"] ?? "", env["VYRE_PASSWORD"] ?? "")
        XCTAssertTrue(home(app, of: second, 40), "the second Space did not open")
        XCTAssertFalse(app.staticTexts["Bruno"].exists, "an agent of the first Space stands in the second")
        app.buttons["Chats"].tap()
        keep(app, "s-second-chats")
        XCTAssertTrue(see(app, "Juno"), "the chats of the second Space are not there")
        // all of these stand at the top of the first one's list
        for chat in ["Pay the printer", "Build the shop", "Icons for the app"] {
            XCTAssertFalse(see(app, chat, 1), "a chat of the first Space stands in the second")
        }
        // and back, and it is still so after a start
        app.buttons["You"].firstMatch.tap()
        let other = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Acme'")).firstMatch
        XCTAssertTrue(other.waitForExistence(timeout: 10), "the first Space is not named")
        keep(app, "s-both")
        other.tap()
        XCTAssertTrue(home(app, of: "Acme", 40), "the first Space does not come back")
        app.terminate()
        app.launch()
        XCTAssertTrue(home(app, of: "Acme"))
        // the mark on Home opens the list of both
        app.buttons["Vyre, Acme"].tap()
        XCTAssertTrue(app.buttons[second].waitForExistence(timeout: 10), "the other Space is not on the list")
        keep(app, "s-mark")
        app.buttons[second].tap()
        XCTAssertTrue(home(app, of: second))
        app.buttons["Vyre, \(second)"].tap()
        app.buttons["Acme"].firstMatch.tap()
        XCTAssertTrue(home(app, of: "Acme"))
        // signing out of one leaves the other
        app.buttons["You"].firstMatch.tap()
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", second)).firstMatch.tap()
        XCTAssertTrue(home(app, of: second))
        app.buttons["You"].firstMatch.tap()
        app.swipeUp()
        app.buttons["Sign out"].tap()
        XCTAssertTrue(home(app, of: "Acme", 40), "signing out of one took the other too")
        app.buttons["You"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Sign in to another Space"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", second)).firstMatch.exists)
    }
}
