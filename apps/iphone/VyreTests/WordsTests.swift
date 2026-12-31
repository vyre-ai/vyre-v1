import VyreKit
import XCTest
@testable import Vyre

/// The words the pages make of what the server says.
@MainActor
final class WordsTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_798_400_000)
    private func at(_ secondsAgo: Double) -> Double { (now.timeIntervalSince1970 - secondsAgo) * 1000 }

    func testHowLongSomethingWaits() {
        let waits: [Double] = [10, 2400, 10_800, 108_000, 262_800]
        XCTAssertEqual(waits.map { When.since(at($0), now: now) }, ["now", "40 min", "3 h", "1 day", "3 days"])
        XCTAssertEqual(When.ago(at(5), now: now), "just now")
        XCTAssertEqual(When.ago(at(120), now: now), "2 min ago")
    }

    func testTasksByDay() {
        let day = 86_400_000.0
        let end = Calendar.current.startOfDay(for: now).timeIntervalSince1970 * 1000
        let tasks: [JSON] = [
            ["id": "none"], ["id": "later", "due": .number(end + 3 * day)], ["id": "late", "due": .number(end - 2 * day)],
            ["id": "today", "due": .number(end + 3_600_000)], ["id": "turn", "yourTurn": true],
        ]
        let days = TasksPage.days(tasks, now: now)
        XCTAssertEqual(days.map(\.0), ["Today", "Later", "No day"])
        XCTAssertEqual(days[0].1.map { $0["id"].text }, ["turn", "late", "today"])
    }

    func testMailShowsOneRowForAConversation() {
        let letters: [JSON] = [
            ["id": "1", "threadId": "a", "sentAt": 10, "direction": "in", "from": ["name": "Mo", "address": "mo@x.y"]],
            ["id": "2", "threadId": "a", "sentAt": 20, "direction": "out", "from": ["address": "me@x.y"], "to": [["address": "mo@x.y"]]],
            ["id": "3", "threadId": "b", "sentAt": 15, "status": "draft"],
        ]
        let rows = MailPage.newest(letters)
        XCTAssertEqual(rows.map { $0["id"].text }, ["2"])
        XCTAssertEqual(MailPage.other(rows[0]), "mo@x.y")
        XCTAssertEqual(MailPage.other(letters[0]), "Mo")
    }

    func testWhatIsLeftOfAnAccount() {
        XCTAssertEqual(AccountWords.left(["accounts": [["usable": true, "limits": ["session": ["pct": 38], "week": ["pct": 12]]]]]), "62% left")
        XCTAssertEqual(AccountWords.left(["accounts": [["usable": true]]]), "", "nothing is said when the server does not know")
    }

    func testAnAutomationSaysHowItWent() {
        XCTAssertEqual(AutomationsPage.last(["status": "on"]), "Has not run yet")
        XCTAssertTrue(AutomationsPage.last(["status": "on", "lastRun": ["at": 1, "status": "failed", "why": "No key."]]).hasPrefix("Did not work"))
    }
}
