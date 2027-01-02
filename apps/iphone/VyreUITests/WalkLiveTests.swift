import XCTest

/// Compute Manager and the server's terminal, on a server with nothing else in it (test/iphone-walk-server.ts). LiveTests test8 and test9 need a second computer and jobs.
final class WalkLiveTests: LiveCase {
    @MainActor
    func testComputeManagerAndTerminal() throws {
        let app = try open()
        app.buttons["You"].firstMatch.tap()
        app.buttons["Compute Manager"].tap()
        XCTAssertTrue(app.staticTexts["Compute Manager"].firstMatch.waitForExistence(timeout: 20))
        let server = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Acme'")).firstMatch
        XCTAssertTrue(server.waitForExistence(timeout: 20), "the server is not listed")
        keep(app, "w1-compute")
        server.tap()
        XCTAssertTrue(see(app, "Processor"), "the server's page does not open")
        keep(app, "w2-server")
        let terminal = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Terminal'")).firstMatch
        guard terminal.waitForExistence(timeout: 10) else { throw XCTSkip("Terminal shows only while one is open on the server") }
        terminal.tap()
        keep(app, "w3-terminal")
        XCTAssertTrue(app.buttons["Take the keyboard"].waitForExistence(timeout: 20))
        app.buttons["Take the keyboard"].tap()
        XCTAssertTrue(app.buttons["Give it back"].waitForExistence(timeout: 10))
        app.typeText("echo it-is-$((41+1))\n")
        XCTAssertTrue(see(app, "it-is-42", 15), "what was typed did not run")
        keep(app, "w4-typed")
    }
}
