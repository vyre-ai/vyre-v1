import XCTest

/// The long run behind "no drops": the app open against a real server for VYRE_RUN_MINUTES with long answers coming in, then VYRE_RUN_SWITCHES short trips to the home screen.
/// It does not judge the line itself: the ends are read from the phone's log, category "line".
final class LineRunLiveTests: LiveCase {
    @MainActor
    func testTheLineStaysUp() throws {
        let env = ProcessInfo.processInfo.environment
        guard let minutes = env["VYRE_RUN_MINUTES"].flatMap(Double.init) else { throw XCTSkip("a long run, asked for by name") }
        let app = try open()
        chat(app, "Hello")
        let box = app.textFields.matching(NSPredicate(format: "placeholderValue BEGINSWITH 'Ask ' OR placeholderValue BEGINSWITH 'Message'")).firstMatch
        XCTAssertTrue(box.waitForExistence(timeout: 10), "no box to write in")
        let end = Date().addingTimeInterval(minutes * 60)
        var sent = 0
        while Date() < end {
            sent += 1
            box.tap()
            box.typeText("Run \(sent)")
            app.buttons["Send"].tap()
            XCTAssertTrue(see(app, "Run \(sent)", 30), "message \(sent) did not show")
            Thread.sleep(forTimeInterval: min(150, max(1, end.timeIntervalSinceNow)))
        }
        keep(app, "after-run")
        for turn in 0..<(env["VYRE_RUN_SWITCHES"].flatMap(Int.init) ?? 0) {
            XCUIDevice.shared.press(.home)
            Thread.sleep(forTimeInterval: [2.0, 8, 15, 60][turn % 4])
            app.activate()
            XCTAssertTrue(app.buttons["More"].waitForExistence(timeout: 15))
            Thread.sleep(forTimeInterval: 3)
        }
        keep(app, "after-switches")
    }

    /// Twenty short trips to another app and VYRE_RUN_LOCKS locks of over a minute, while somebody else writes "tick <seconds since 1970>" every ten seconds into the open chat.
    /// After each return every tick of the time away must be there. Needs a server that does the writing.
    @MainActor
    func testNothingIsLostAcrossSwitchesAndLocks() throws {
        let env = ProcessInfo.processInfo.environment
        guard let locks = env["VYRE_RUN_LOCKS"].flatMap(Int.init) else { throw XCTSkip("a long run, asked for by name") }
        let app = try open()
        chat(app, env["VYRE_TICK_CHAT"] ?? "Ilian Petrov")
        XCTAssertTrue(ticks(app, after: Date(), within: 30) != nil, "nothing is being written into the chat")
        for turn in 0..<20 {
            let away = [2.0, 5, 8, 12, 15][turn % 5]
            let left = Date()
            XCUIDevice.shared.press(.home)
            Thread.sleep(forTimeInterval: away)
            app.activate()
            came(app, from: left, "switch \(turn + 1) of \(Int(away)) s")
            Thread.sleep(forTimeInterval: 3)
        }
        keep(app, "after-switches")
        for turn in 0..<locks {
            let left = Date()
            XCUIDevice.shared.perform(NSSelectorFromString("pressLockButton"))
            Thread.sleep(forTimeInterval: 75)
            XCUIDevice.shared.press(.home)
            app.activate()
            came(app, from: left, "lock \(turn + 1) of 75 s")
            Thread.sleep(forTimeInterval: 5)
        }
        keep(app, "after-locks")
    }

    @MainActor
    private func came(_ app: XCUIApplication, from left: Date, _ what: String) {
        let returned = Date()
        // the newest tick written before the return
        guard let seen = ticks(app, after: returned.addingTimeInterval(-11), within: 30) else { return XCTFail("\(what): what was written meanwhile did not come") }
        let shownMs = Int(Date().timeIntervalSince(returned) * 1000)
        let since = seen.filter { Double($0) >= left.timeIntervalSince1970 - 10 }
        let holes = zip(since, since.dropFirst()).filter { $0.1 - $0.0 > 12 }
        XCTAssertTrue(holes.isEmpty, "\(what): a tick is missing in \(since)")
        print("AWAY \(what): all there, \(since.count) ticks, seen \(shownMs) ms after the return")
    }

    /// The times of the ticks on screen, once one as new as `after` is among them.
    @MainActor
    private func ticks(_ app: XCUIApplication, after: Date, within: TimeInterval) -> [Int]? {
        let end = Date().addingTimeInterval(within)
        let found = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'tick '"))
        while Date() < end {
            let all = found.allElementsBoundByIndex.compactMap { Int($0.label.dropFirst(5)) }.sorted()
            if let last = all.last, Double(last) >= after.timeIntervalSince1970 { return all }
            Thread.sleep(forTimeInterval: 0.2)
        }
        return nil
    }
}
