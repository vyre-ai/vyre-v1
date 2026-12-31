import XCTest

/// What a person does, on the real screens of a real Vyre.
final class LiveTests: LiveCase {
    @MainActor
    func test1SignInAndTheFourPages() throws {
        let app = try open()
        XCTAssertTrue(app.buttons["Review"].firstMatch.waitForExistence(timeout: 40), "nothing waits on Home")
        keep(app, "1-home")
        app.swipeLeft()
        XCTAssertTrue(see(app, "Pay the printer"), "a swipe does not reach Chats")
        XCTAssertTrue(app.buttons["Chats"].isSelected)
        keep(app, "1-chats")
        app.buttons["Team"].tap()
        XCTAssertTrue(see(app, "Maya Lind"), "nobody on Team")
        keep(app, "1-team")
        app.buttons["Files"].tap()
        XCTAssertTrue(see(app, "Everybody's files"))
        XCTAssertTrue(see(app, "Website"))
        keep(app, "1-files")
        // the plus stands on all four
        for page in ["Home", "Chats", "Team", "Files"] {
            app.buttons[page].tap()
            XCTAssertTrue(app.buttons["New"].isHittable, page)
        }
    }

    @MainActor
    func test2ThePlusStartsAChatThatStandsThereAtOnce() throws {
        let app = try open()
        app.buttons["New"].tap()
        let box = app.textFields.matching(NSPredicate(format: "placeholderValue BEGINSWITH 'Ask '")).firstMatch
        XCTAssertTrue(box.waitForExistence(timeout: 10))
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "the keyboard is not up")
        keep(app, "2-new")
        let words = "Pears for breakfast \(Int.random(in: 100...999))"
        box.typeText(words)
        app.buttons["Send"].tap()
        XCTAssertTrue(see(app, words, 3), "the words do not stand in the chat at once")
        XCTAssertTrue(see(app, answer, 60), "no answer")
        keep(app, "2-chat")
        back(app)
        // the same chat is on the list, and the plus goes on with it
        app.buttons["Chats"].tap()
        XCTAssertTrue(see(app, words) || see(app, answer), "the new chat is not on the list")
        app.buttons["New"].tap()
        XCTAssertTrue(app.staticTexts["Or go on with"].waitForExistence(timeout: 10))
        app.buttons["Close"].tap()
    }

    @MainActor
    func test3NewAgentSaysHello() throws {
        let app = try open()
        app.buttons["Team"].tap()
        let new = app.buttons["New agent"].firstMatch
        XCTAssertTrue(new.waitForExistence(timeout: 20))
        new.tap()
        XCTAssertTrue(app.staticTexts["What should it do?"].waitForExistence(timeout: 10))
        keep(app, "3-new-agent")
        let box = app.textFields["It should..."].firstMatch
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        box.typeText("Waters the plants in the office")
        app.buttons["Send"].tap()
        let name = app.textFields["Name"]
        XCTAssertTrue(name.waitForExistence(timeout: 30), "no draft came")
        let called = "Fern\(Int.random(in: 10...99))"
        name.tap()
        name.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 14) + called)
        keep(app, "3-draft")
        // the keyboard may lie over it
        app.swipeUp()
        app.buttons["Add \(called)"].tap()
        XCTAssertTrue(see(app, answer, 60), "it did not say hello")
        back(app)
        XCTAssertTrue(see(app, called), "it is not on Team")
    }

    @MainActor
    func test4AFaceOpensTheCard() throws {
        let app = try open()
        app.buttons["Team"].tap()
        XCTAssertTrue(see(app, "Bruno"))
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Bruno'")).element(boundBy: hittable(app, "Bruno")).tap()
        XCTAssertTrue(app.staticTexts["Writes and ships code"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["New chat"].isHittable)
        XCTAssertTrue(see(app, "Runs on"))
        keep(app, "4-agent")
        app.buttons["New chat"].tap()
        XCTAssertTrue(app.textFields["Ask Bruno"].waitForExistence(timeout: 10), "not a chat with the one of the card")
        app.buttons["Close"].tap()
        // a face in a chat row is a press of its own
        app.buttons["Chats"].tap()
        XCTAssertTrue(see(app, "Pay the printer"))
        for _ in 0..<10 where !app.buttons.matching(NSPredicate(format: "label CONTAINS 'Bills for December'")).firstMatch.isHittable { app.swipeUp(velocity: .slow) }
        app.buttons.matching(NSPredicate(format: "label == 'Lena'")).element(boundBy: hittable(app, "Lena", exact: true)).tap()
        XCTAssertTrue(app.buttons["Last chat"].waitForExistence(timeout: 10))
        app.swipeDown(velocity: .fast)
        // people have one too, and Message opens the one chat with them
        app.buttons["Team"].tap()
        app.swipeUp()
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Ilian Petrov'")).firstMatch.tap()
        XCTAssertTrue(app.buttons["Message"].waitForExistence(timeout: 10))
        keep(app, "4-person")
        app.buttons["Message"].tap()
        XCTAssertTrue(app.textFields["Message Ilian"].waitForExistence(timeout: 20))
    }

    @MainActor
    func test5FilesAndAnAgentInAFolder() throws {
        let app = try open()
        app.buttons["Files"].tap()
        XCTAssertTrue(see(app, "Website"))
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Website'")).firstMatch.tap()
        XCTAssertTrue(see(app, "Chats here"))
        XCTAssertTrue(see(app, "Prices page"))
        keep(app, "5-folder")
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Plan.md'")).firstMatch.tap()
        XCTAssertTrue(see(app, "The new site", 30), "the file is not shown")
        XCTAssertTrue(app.buttons["Share"].exists)
        keep(app, "5-file")
        app.buttons["Ask about it"].tap()
        XCTAssertTrue(app.buttons["Take Plan.md out"].waitForExistence(timeout: 10), "the file does not go along")
        app.buttons["Close"].tap()
        let box = app.textFields.matching(NSPredicate(format: "placeholderValue ENDSWITH 'in Website'")).firstMatch
        XCTAssertTrue(box.waitForExistence(timeout: 10))
        box.tap()
        let words = "Count the pages \(Int.random(in: 100...999))"
        box.typeText(words)
        app.buttons["Send"].tap()
        XCTAssertTrue(see(app, words, 5))
        XCTAssertTrue(see(app, answer, 60), "no answer in the folder's chat")
        back(app)
        XCTAssertTrue(see(app, words) || see(app, answer), "the chat is not among the folder's chats")
    }

    @MainActor
    func test6Search() throws {
        let app = try open()
        app.buttons["Search"].tap()
        let field = app.textFields["Chats, people, agents, files"]
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        XCTAssertTrue(see(app, "Lately"))
        field.typeText("bud")
        XCTAssertTrue(see(app, "budget.csv", 20), "a file is not found")
        type(field, "Lena")
        XCTAssertTrue(app.staticTexts["Agents"].waitForExistence(timeout: 10))
        keep(app, "6-found")
        type(field, "Maya")
        XCTAssertTrue(see(app, "Maya Lind"))
        type(field, "xqzv")
        XCTAssertTrue(see(app, "Nothing with these words", 20))
        type(field, "Website")
        let folder = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Website, Only you'")).firstMatch
        XCTAssertTrue(folder.waitForExistence(timeout: 20), "a folder is not found")
        folder.tap()
        XCTAssertTrue(see(app, "Chats here", 20), "a found folder does not open")
    }

    @MainActor
    func test7YourOwnPage() throws {
        let app = try open()
        app.buttons["You"].firstMatch.tap()
        XCTAssertTrue(see(app, "Dana Reyes"))
        keep(app, "7-you")
        for (page, holds) in [
            ("Projects", "New website"), ("Tasks", "Sign the lease"), ("Calendar", "Lunch with Ilian"), ("Automations", "Morning numbers"),
            ("Records", "Clients"), ("Vault", "Shop Login"), ("Mail", "No mailbox is connected"), ("AI accounts", "Dana Claude"), ("Skills & Connectors", "weekly-report"),
        ] {
            let press = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", page)).firstMatch
            XCTAssertTrue(press.waitForExistence(timeout: 10), page)
            press.tap()
            XCTAssertTrue(see(app, holds, 20), "\(page) does not show \(holds)")
            XCTAssertFalse(see(app, "never-shown-anywhere", 0.1), "a secret is on the screen")
            keep(app, "7-" + page.split(separator: " ")[0].lowercased())
            back(app)
        }
        // what is written in the Forum stands there, and a thank you is counted
        app.buttons["Forum"].tap()
        let box = app.textFields["Write to everyone"].firstMatch
        XCTAssertTrue(box.waitForExistence(timeout: 10))
        box.tap()
        let words = "The kettle is new \(Int.random(in: 100...999))"
        box.typeText(words)
        app.buttons["Send"].tap()
        XCTAssertTrue(see(app, words, 20), "the post is not there")
        app.buttons["Thanks, 0"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Thanks, 1"].firstMatch.waitForExistence(timeout: 10), "the thank you is not counted")
        back(app)
        // away, and back again
        let away = app.switches.matching(NSPredicate(format: "label BEGINSWITH 'Away'")).firstMatch
        XCTAssertTrue(away.waitForExistence(timeout: 10))
        for value in ["1", "0"] {
            away.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.5)).tap()
            let turned = expectation(for: NSPredicate(format: "value == %@", value), evaluatedWith: away)
            wait(for: [turned], timeout: 10)
        }
    }

    @MainActor
    func test8TheComputeManager() throws {
        let app = try open()
        app.buttons["You"].firstMatch.tap()
        app.buttons["Compute Manager"].tap()
        let job = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Test the forms'")).firstMatch
        XCTAssertTrue(job.waitForExistence(timeout: 20))
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label CONTAINS 'Test the forms, Your chat'")).firstMatch.waitForExistence(timeout: 20))
        keep(app, "8-compute")
        // By hand: held, carried over the server's card, let go. The cards fold while a job is carried, so the server is not
        // where it was: it is the third under the name of the page, 81 points apart.
        let top = app.staticTexts["Compute Manager"].firstMatch.frame.maxY
        let server = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 200, dy: top + 214))
        job.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .press(forDuration: 0.8, thenDragTo: server, withVelocity: 200, thenHoldForDuration: 1.5)
        XCTAssertTrue(app.buttons["Undo"].waitForExistence(timeout: 10), "carrying it does not move it")
        XCTAssertTrue(see(app, "Test the forms, Comes here after this answer", 10), "it does not stand on the new card")
        keep(app, "8-moved")
        app.buttons["Undo"].tap()
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label CONTAINS 'Test the forms, Your chat'")).firstMatch.waitForExistence(timeout: 15), "Undo does not take it back")
        // by pressing
        job.tap()
        app.buttons["Move to another computer"].tap()
        keep(app, "8-move-to")
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Acme, Lots of room'")).allElementsBoundByIndex.last?.tap()
        XCTAssertTrue(see(app, "Goes on at Acme after this answer", 10))
        XCTAssertTrue(see(app, "Test the forms, Comes here after this answer", 10), "it does not stand on the new card")
        app.buttons["Undo"].tap()
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label CONTAINS 'Test the forms, Your chat'")).firstMatch.waitForExistence(timeout: 15))
        // shared work does not lift
        app.buttons.matching(NSPredicate(format: "label CONTAINS 'Words for the shop, Shared work'")).firstMatch.press(forDuration: 1)
        XCTAssertTrue(see(app, "Shared work stays on Acme", 5))
    }

    @MainActor
    func test9OneComputerAndItsTerminal() throws {
        let app = try open()
        app.buttons["You"].firstMatch.tap()
        app.buttons["Compute Manager"].tap()
        let studio = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Studio'")).firstMatch
        XCTAssertTrue(studio.waitForExistence(timeout: 20))
        studio.tap()
        XCTAssertTrue(see(app, "Processor"))
        keep(app, "9-studio")
        app.buttons["7 days"].tap()
        XCTAssertTrue(see(app, "in 7 days"))
        back(app)
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Acme'")).firstMatch.tap()
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Terminal'")).firstMatch.tap()
        XCTAssertTrue(app.buttons["Take the keyboard"].waitForExistence(timeout: 20))
        app.buttons["Take the keyboard"].tap()
        XCTAssertTrue(app.buttons["Give it back"].waitForExistence(timeout: 10))
        let number = Int.random(in: 1000...9999)
        app.typeText("echo it-is-$((\(number)+1))\n")
        XCTAssertTrue(see(app, "it-is-\(number + 1)", 15), "what was typed did not run")
        // a line longer than the phone is wide
        app.typeText("echo a line that is much longer than a phone is wide, so it has to go on in the next line and nothing of it is lost at the right\n")
        sleep(2)
        keep(app, "9-terminal")
        XCTAssertLessThanOrEqual(app.scrollViews.firstMatch.staticTexts.firstMatch.frame.maxX, app.frame.width, "the line runs off the screen")
        app.buttons["Control"].tap()
        app.typeText("c")
        app.buttons["Give it back"].tap()
        XCTAssertTrue(app.buttons["Take the keyboard"].waitForExistence(timeout: 10))
    }

    /// The last one: everything of this person goes from the phone.
    @MainActor
    func testZSignOut() throws {
        let app = try open()
        app.buttons["You"].firstMatch.tap()
        app.swipeUp()
        app.buttons["Sign out"].tap()
        XCTAssertTrue(app.buttons["Scan the code"].waitForExistence(timeout: 20))
        app.terminate()
        app.launch()
        XCTAssertTrue(app.buttons["Scan the code"].waitForExistence(timeout: 20), "still signed in after a start")
    }
}
