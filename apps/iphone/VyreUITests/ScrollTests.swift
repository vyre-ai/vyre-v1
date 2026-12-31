import XCTest

/// A finger that lands on a message must scroll the chat. Only a clear slide to the right is a reply.
final class ScrollTests: XCTestCase {
    @MainActor
    private func open(_ more: String...) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-scroll-check"] + more
        app.launch()
        XCTAssertTrue(app.staticTexts["Message 200"].waitForExistence(timeout: 30), "the chat does not open at its end")
        return app
    }

    /// The highest number of the messages in view.
    @MainActor
    private func last(_ app: XCUIApplication) -> Int {
        app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Message '")).allElementsBoundByIndex
            .filter { app.frame.intersects($0.frame) }
            .compactMap { Int($0.label.dropFirst(8)) }.max() ?? -1
    }

    @MainActor
    private func drag(_ app: XCUIApplication, from: CGVector, to: CGVector) {
        app.coordinate(withNormalizedOffset: from)
            .press(forDuration: 0.02, thenDragTo: app.coordinate(withNormalizedOffset: to), withVelocity: .default, thenHoldForDuration: 0.1)
    }

    @MainActor
    func testAFingerOnAMessageScrollsBothWays() {
        let app = open()
        drag(app, from: CGVector(dx: 0.4, dy: 0.35), to: CGVector(dx: 0.42, dy: 0.8))
        let up = last(app)
        XCTAssertLessThan(up, 200, "a slow drag did not scroll up")
        app.swipeDown(velocity: .fast)
        app.swipeDown(velocity: .fast)
        let far = last(app)
        XCTAssertLessThan(far, up - 3, "a flick did not scroll up")
        app.swipeUp(velocity: .fast)
        XCTAssertGreaterThan(last(app), far, "it does not scroll back down")
        XCTAssertTrue(app.staticTexts["Replied 0"].exists, "scrolling counted as a reply")
    }

    @MainActor
    func testASlideToTheRightIsAReply() {
        let app = open()
        drag(app, from: CGVector(dx: 0.3, dy: 0.5), to: CGVector(dx: 0.8, dy: 0.51))
        XCTAssertTrue(app.staticTexts["Replied 1"].waitForExistence(timeout: 5))
    }

    @MainActor
    func testReadingFurtherUpStaysWhereItIsWhileAnAnswerGrows() {
        let app = open("-writing")
        app.swipeDown(velocity: .fast)
        app.swipeDown(velocity: .fast)
        sleep(2)
        let seen = last(app)
        XCTAssertLessThan(seen, 200)
        app.buttons["Write"].tap()
        let row = app.staticTexts["Message \(seen)"].frame.minY
        sleep(4)
        XCTAssertEqual(app.staticTexts["Message \(seen)"].frame.minY, row, accuracy: 2, "the page moved under the reader")
    }

    /// Where a message ends and the box begins: nothing may hide behind the keyboard.
    @MainActor
    private func inView(_ app: XCUIApplication, _ number: Int) -> Bool {
        let row = app.staticTexts["Message \(number)"], box = app.textFields["Box"]
        return row.waitForExistence(timeout: 5) && row.frame.minY > 0 && row.frame.maxY < box.frame.minY
    }

    @MainActor
    func testTheKeyboardNeverCoversTheLastMessage() {
        let app = open()
        app.textFields["Box"].tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
        sleep(1)
        XCTAssertTrue(inView(app, 200), "the keyboard covers the last message")
        for number in 201...203 {
            app.textFields["Box"].typeText("hello")
            app.buttons["Send"].tap()
            sleep(1)
            XCTAssertTrue(inView(app, number), "message \(number) went in behind the keyboard")
        }
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.lifetime = .keepAlways
        add(shot)
        app.swipeDown(velocity: .fast)
        app.swipeDown(velocity: .fast)
        XCTAssertLessThan(last(app), 203, "it can not be scrolled after sending")
    }
}
