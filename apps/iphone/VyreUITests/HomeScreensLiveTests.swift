import XCTest

/// Home, Chats, Team and Files: the plus and Search on all four, a face that opens its owner, and what is typed on Home going on in the one main chat.
final class HomeScreensLiveTests: LiveCase {
    @MainActor
    func testFourPagesAndOneMainChatFromHome() throws {
        let app = try open()
        for page in ["Home", "Chats", "Team", "Files"] {
            app.buttons[page].tap()
            XCTAssertTrue(app.buttons["New"].isHittable, "no plus on \(page)")
            let search = app.buttons.matching(identifier: "Search").element(boundBy: hittable(app, "Search", exact: true))
            XCTAssertTrue(search.isHittable, "no search on \(page)")
            keep(app, "page-\(page.lowercased())")
        }

        app.buttons["Home"].tap()
        let first = "Pears \(Int.random(in: 100...999))"
        start(app, first)
        keep(app, "new-1")
        back(app)
        app.buttons["Home"].tap()
        app.buttons["New"].tap()
        XCTAssertTrue(app.buttons["New chat"].waitForExistence(timeout: 10), "the plus on Home does not offer a chat of its own")
        keep(app, "main-page")
        app.buttons["Close"].tap()
        let second = "Plums \(Int.random(in: 100...999))"
        start(app, second)
        XCTAssertTrue(see(app, first, 8), "the second send from Home did not land in the chat of the first")
        keep(app, "new-2")
        back(app)

        // a chat of its own is a separate choice
        app.buttons["Home"].tap()
        app.buttons["New"].tap()
        app.buttons["New chat"].tap()
        let box = app.textFields.matching(NSPredicate(format: "placeholderValue BEGINSWITH 'Ask '")).firstMatch
        XCTAssertTrue(box.waitForExistence(timeout: 10))
        let third = "Figs \(Int.random(in: 100...999))"
        box.typeText(third)
        app.buttons["Send"].tap()
        XCTAssertTrue(see(app, third, 5))
        XCTAssertFalse(see(app, first, 2), "New chat went on in the main chat")
        back(app)
        app.buttons["Chats"].tap()
        XCTAssertTrue(see(app, third) || see(app, "ok"), "the new chat is not on the list")
        keep(app, "chats-after")

        app.buttons["Team"].tap()
        XCTAssertTrue(see(app, "Bruno"))
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Bruno'")).element(boundBy: hittable(app, "Bruno")).tap()
        XCTAssertTrue(app.buttons["New chat"].waitForExistence(timeout: 10), "a face does not open its owner")
        keep(app, "face")
    }
}
