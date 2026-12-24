import XCTest

/// One picture per screen. The workflow runs this on a small and a large iPhone, light and dark, and keeps the pictures.
final class ScreenshotTests: XCTestCase {
    @MainActor
    func testStartScreen() {
        let app = XCUIApplication()
        app.launch()
        XCTAssertTrue(app.staticTexts["start.title"].waitForExistence(timeout: 30))
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "start"
        shot.lifetime = .keepAlways
        add(shot)
    }
}
