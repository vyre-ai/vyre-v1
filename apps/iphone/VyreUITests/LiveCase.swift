import XCTest

/// Against a real Vyre with a small company in it: agents, chats, files and computers.
/// Skipped unless a server is named: TEST_RUNNER_VYRE_SERVER, _USER, _PASSWORD and _ANSWER (words every answer of the stand-in holds).
class LiveCase: XCTestCase {
    var answer = ""

    /// What stood on the screen when it went wrong.
    @MainActor
    override func tearDown() async throws {
        guard testRun?.failureCount ?? 0 > 0 else { return }
        let app = XCUIApplication()
        keep(app, "failed")
        let tree = XCTAttachment(string: app.debugDescription)
        tree.name = "failed-tree"
        tree.lifetime = .keepAlways
        add(tree)
    }

    /// Opens the app, and signs in when it is not.
    @MainActor
    func open() throws -> XCUIApplication {
        let env = ProcessInfo.processInfo.environment
        guard let server = env["VYRE_SERVER"], let user = env["VYRE_USER"], let password = env["VYRE_PASSWORD"], let answer = env["VYRE_ANSWER"]
        else { throw XCTSkip("no server named") }
        self.answer = answer
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()
        if atTheDoor(app) { signIn(app, server, user, password) }
        XCTAssertTrue(app.buttons["New"].waitForExistence(timeout: 60), "the app did not open")
        return app
    }

    @MainActor
    func signIn(_ app: XCUIApplication, _ server: String, _ user: String, _ password: String) {
        lookUp(app, server)
        XCTAssertTrue(app.textFields["Username"].waitForExistence(timeout: 20), "the team was not found")
        app.textFields["Username"].tap()
        app.textFields["Username"].typeText(user)
        app.secureTextFields["Password"].tap()
        app.secureTextFields["Password"].typeText(password)
        app.buttons["Sign in"].tap()
        notNow(app)
    }

    /// True on the first page of somebody who is not signed in.
    @MainActor
    func atTheDoor(_ app: XCUIApplication) -> Bool {
        let hand = app.buttons["Type it instead"]
        if hand.waitForExistence(timeout: 5) { return true }
        // the server ended the last sign-in: the address is there already
        guard app.textFields["Address"].exists else { return false }
        app.navigationBars.buttons.firstMatch.tap()
        return hand.waitForExistence(timeout: 5)
    }

    /// By hand, up to the page of the team.
    @MainActor
    func lookUp(_ app: XCUIApplication, _ server: String) {
        app.buttons["Type it instead"].tap()
        let field = app.textFields["Address"]
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        field.tap()
        type(field, server)
        app.buttons["Continue"].tap()
    }

    @MainActor
    func notNow(_ app: XCUIApplication) {
        // iOS offers to save the password, in a sheet over the app. It is the system asking, not Vyre.
        let notNow = app.buttons["Not Now"]
        guard notNow.waitForExistence(timeout: 15) else { return }
        // a press while the sheet still slides in is lost
        for _ in 0..<5 where notNow.exists {
            if notNow.isHittable { notNow.tap() }
            _ = notNow.waitForNonExistence(timeout: 2)
        }
    }

    /// These words are on the screen, anywhere.
    @MainActor
    func see(_ app: XCUIApplication, _ words: String, _ seconds: Double = 15) -> Bool {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch.waitForExistence(timeout: seconds)
    }

    /// Which of the buttons with this name is on the screen: the pages beside this one have them too.
    @MainActor
    func hittable(_ app: XCUIApplication, _ name: String, exact: Bool = false) -> Int {
        let all = app.buttons.matching(NSPredicate(format: exact ? "label == %@" : "label BEGINSWITH %@", name))
        let width = app.frame.width
        return (0..<all.count).first { i in
            let frame = all.element(boundBy: i).frame
            return frame.midX > 0 && frame.midX < width && frame.midY > 0 && frame.midY < app.frame.height
        } ?? 0
    }

    @MainActor
    func wait(_ seconds: Double, _ true_: () -> Bool) -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            if true_() { return true }
            usleep(200_000)
        }
        return true_()
    }

    /// On Home the mark says which Space is open.
    @MainActor
    func home(_ app: XCUIApplication, of space: String, _ seconds: Double = 30) -> Bool {
        app.descendants(matching: .any)["Vyre, \(space)"].firstMatch.waitForExistence(timeout: seconds)
    }

    @MainActor
    func type(_ field: XCUIElement, _ words: String) {
        let had = (field.value as? String)?.count ?? 0
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: had) + words)
    }

    /// The system's own way back, from the edge.
    @MainActor
    func back(_ app: XCUIApplication) {
        app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.4))
            .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.4)))
        XCTAssertTrue(app.buttons["New"].waitForExistence(timeout: 10) || app.navigationBars.firstMatch.exists)
    }

    @MainActor
    func keep(_ app: XCUIApplication, _ name: String) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    /// Finds a chat by its name and opens it.
    @MainActor
    func chat(_ app: XCUIApplication, _ name: String) {
        app.buttons["Search"].firstMatch.tap()
        let field = app.textFields["Chats, people, agents, files"]
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        field.typeText(name)
        let row = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 20), "no chat \(name)")
        row.tap()
        XCTAssertTrue(app.buttons["More"].waitForExistence(timeout: 20), "the chat did not open")
    }

    /// Starts a chat with these words.
    @MainActor
    func start(_ app: XCUIApplication, _ words: String) {
        app.buttons["New"].firstMatch.tap()
        let box = app.textFields.matching(NSPredicate(format: "placeholderValue BEGINSWITH 'Ask '")).firstMatch
        XCTAssertTrue(box.waitForExistence(timeout: 10))
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        box.typeText(words)
        app.buttons["Send"].tap()
        XCTAssertTrue(see(app, words, 5))
    }
}
