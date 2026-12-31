import XCTest

/// The way in, by hand and by the code, against a real Vyre. The test is the computer: it shows the code and types the number.
final class SignInLiveTests: LiveCase {
    private var server = ""
    private var user = ""
    private var password = ""

    override func setUpWithError() throws {
        let env = ProcessInfo.processInfo.environment
        guard let server = env["VYRE_SERVER"], let user = env["VYRE_USER"], let password = env["VYRE_PASSWORD"] else { throw XCTSkip("no server named") }
        (self.server, self.user, self.password) = (server, user, password)
        continueAfterFailure = false
    }

    @MainActor
    func test1ByHand() throws {
        let app = signedOut([])
        keep(app, "i1-welcome")
        lookUp(app, "nobody.invalid")
        XCTAssertTrue(see(app, "Can't reach that address", 40))
        XCTAssertTrue(app.buttons["Continue"].isHittable, "the keyboard lies over the button")
        let address = app.textFields["Address"]
        type(address, "http://192.168.1.4")
        app.buttons["Continue"].tap()
        XCTAssertTrue(see(app, "It has to start with https"))
        type(address, server)
        keep(app, "i1-address")
        app.buttons["Continue"].tap()
        XCTAssertTrue(app.staticTexts["Acme"].waitForExistence(timeout: 20), "the team is not named")
        app.textFields["Username"].typeText(user)
        app.secureTextFields["Password"].tap()
        app.secureTextFields["Password"].typeText("wrong")
        app.buttons["Show the password"].tap()
        XCTAssertEqual(app.textFields["Password"].value as? String, "wrong")
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        sleep(1)
        XCTAssertTrue(app.buttons["Sign in"].isHittable, "the keyboard lies over the button")
        keep(app, "i1-company")
        app.buttons["Sign in"].tap()
        XCTAssertTrue(app.images["exclamationmark.circle"].waitForExistence(timeout: 20) || see(app, "password", 2), "nothing says it was wrong")
        sleep(1)
        keep(app, "i1-wrong")
        XCTAssertTrue(app.buttons["Sign in"].isHittable, "the keyboard lies over the button")
        type(app.textFields["Password"], password)
        app.buttons["Sign in"].tap()
        notNow(app)
        XCTAssertTrue(app.buttons["New"].waitForExistence(timeout: 60))
    }

    @MainActor
    func test2TheCodeLetsThisPhoneIn() async throws {
        let mac = try await Computer(server, user, password)
        let shown = try await mac.show()
        let app = signedOut([shown.text])
        app.buttons["Scan the code"].tap()
        let number = try await number(app)
        // nothing is let in before the yes
        sleep(3)
        try must(!app.buttons["New"].exists)
        let state = try await mac.type(number, shown.id)
        try must(state == "approved")
        try must(app.buttons["New"].waitForExistence(timeout: 60), "the right number does not let the phone in")
        // it holds after a start
        app.terminate()
        app.launch()
        try must(app.buttons["New"].waitForExistence(timeout: 30))
    }

    @MainActor
    func test3TooOldThenANewOne() async throws {
        let mac = try await Computer(server, user, password)
        // the computer shows the next one, and that one runs out
        let replaced = try await mac.show()
        let old = try await mac.show()
        try await Task.sleep(for: .seconds(61))
        let other = try await Computer(server, user, password)
        let new = try await other.show()
        let app = signedOut([replaced.text, old.text, new.text])
        app.buttons["Scan the code"].tap()
        for _ in 0..<2 {
            try must(app.staticTexts["Acme"].waitForExistence(timeout: 20))
            app.buttons["Continue"].tap()
            try must(app.staticTexts["That code is too old"].waitForExistence(timeout: 20))
            keep(app, "i3-too-old")
            app.buttons["Scan again"].tap()
        }
        let number = try await number(app)
        let state = try await other.type(number, new.id)
        try must(state == "approved")
        try must(app.buttons["New"].waitForExistence(timeout: 60))
    }

    @MainActor
    func test4AWrongNumberAndAClosedCode() async throws {
        let mac = try await Computer(server, user, password)
        let first = try await mac.show()
        let app = signedOut([first.text, "WIFI:S:home;;"])
        app.buttons["Scan the code"].tap()
        let number = try await number(app)
        let state = try await mac.type(number == "10" ? "11" : "10", first.id)
        try must(state == "ended")
        try must(app.staticTexts["That was not the number"].waitForExistence(timeout: 20))
        keep(app, "i4-wrong-number")
        try must(!app.buttons["New"].exists)
        app.buttons["Scan again"].tap()
        try must(see(app, "That is not a code from Vyre"))
        app.buttons["Type it instead"].tap()
        try must(app.textFields["Address"].waitForExistence(timeout: 10))

        let second = try await mac.show()
        let again = signedOut([second.text])
        again.buttons["Scan the code"].tap()
        _ = try await self.number(again)
        try await mac.close(second.id)
        try must(again.staticTexts["The code was closed"].waitForExistence(timeout: 20))
    }

    @MainActor
    func test5WhatIsNeverAsked() async throws {
        let app = signedOut(["https://acme.vyre.run/#scan=x&box=key", "http://192.168.1.4/#scan=x"])
        app.buttons["Scan the code"].tap()
        try must(app.staticTexts["This app can not open that address yet"].waitForExistence(timeout: 10))
        app.buttons["Scan again"].tap()
        try must(app.staticTexts["That address is not safe"].waitForExistence(timeout: 10))
        // the codes are used up: the simulator has no camera, which is the same as one that was refused
        app.buttons["Scan again"].tap()
        try must(app.textFields["Address"].waitForExistence(timeout: 10), "without a camera there is no way on")
        try must(see(app, "Vyre can't use the camera"))
        keep(app, "i5-no-camera")
    }

    @MainActor
    func test6TheSixNumbers() async throws {
        let mac = try await Computer(server, user, password)
        let secret = try await mac.asksForNumbers()
        do {
            let app = signedOut([])
            signIn(app, server, user, password)
            let field = app.textFields["Code"]
            try must(field.waitForExistence(timeout: 20), "the numbers are not asked for")
            field.tap()
            type(field, "12")
            app.buttons["Continue"].tap()
            try must(app.images["exclamationmark.circle"].waitForExistence(timeout: 20) || see(app, "code", 2))
            sleep(1)
            keep(app, "i6-numbers")
            // the numbers of now were used to set it up
            type(field, Computer.numbers(secret, later: 1))
            app.buttons["Continue"].tap()
            try must(app.buttons["New"].waitForExistence(timeout: 60))
        } catch {
            try await mac.asksNoMore(password)
            throw error
        }
        try await mac.asksNoMore(password)
    }

    // MARK: -

    @MainActor
    private func number(_ app: XCUIApplication) async throws -> String {
        try must(app.staticTexts["Acme"].waitForExistence(timeout: 20), "the team is not named")
        keep(app, "i2-team")
        app.buttons["Continue"].tap()
        let shown = app.staticTexts["sign.number"]
        try must(shown.waitForExistence(timeout: 20), "no number")
        keep(app, "i2-number")
        return shown.label.replacingOccurrences(of: " ", with: "")
    }

    /// A test that waits for the server goes on after a failed assertion, so this one throws.
    private func must(_ holds: Bool, _ words: String = "not so", line: UInt = #line) throws {
        XCTAssertTrue(holds, words, line: line)
        if !holds { throw NSError(domain: "line \(line): \(words)", code: 1) }
    }

    /// The app with nobody signed in. `codes` is what its camera will see.
    @MainActor
    private func signedOut(_ codes: [String]) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchEnvironment["VYRE_TEST_CODES"] = codes.joined(separator: "\n")
        app.launch()
        if !atTheDoor(app) {
            app.buttons["You"].firstMatch.tap()
            let out = app.buttons["Sign out"]
            for _ in 0..<8 where !(out.exists && out.isHittable) { app.swipeUp() }
            out.tap()
            sleep(2)
            XCTAssertTrue(atTheDoor(app))
        }
        return app
    }
}
