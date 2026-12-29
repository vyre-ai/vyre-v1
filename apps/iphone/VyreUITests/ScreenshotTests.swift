import XCTest

/// One picture per screen. The workflow runs this on a small and a large iPhone, light and dark, and keeps the pictures.
/// Without a Vyre to talk to, the sign-in screen is the one a fresh install shows.
final class ScreenshotTests: XCTestCase {
    @MainActor
    func testSignInScreen() {
        let app = XCUIApplication()
        app.launch()
        XCTAssertTrue(app.staticTexts["sign.title"].waitForExistence(timeout: 30))
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "sign-in"
        shot.lifetime = .keepAlways
        add(shot)
    }
}
