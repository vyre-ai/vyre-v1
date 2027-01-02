import Foundation
import Testing
@testable import VyreKit

@testable import Vyre

/// What the rows of a chat say about the work behind them.
@MainActor struct ChatTests {
    @Test func aStepIsSaidInTheBubble() {
        #expect("Reading files".firstWord.hasSuffix("ing"))
        #expect(ChatSearch.around("green", "One line\nThe door must be green") == "The door must be green")
    }

    @Test func aFarWordIsShownWithWhatStandsBeforeIt() {
        let long = String(repeating: "word ", count: 30) + "petrol green"
        let shown = ChatSearch.around("petrol", long)
        #expect(shown.hasPrefix("\u{2026}") && shown.contains("petrol green") && shown.count < 60)
    }

    @Test func everyWayOfWorkingHasAName() {
        #expect(AlonePage.name("") == "Auto")
        for way in ["auto", "ask", "plan", "never"] { #expect(!AlonePage.name(way).isEmpty) }
    }

    @Test func theModelOfAChatIsThePickedOne() {
        let list: JSON = ["models": [["model": "a", "title": "A", "isDefault": true], ["model": "b", "alias": "bee", "title": "B"]], "picked": ["model": "bee"]]
        #expect(ChatModelPage.picked(list)?["title"].text == "B")
        let none: JSON = ["models": [["model": "a", "title": "A", "isDefault": true]], "picked": [:]]
        #expect(ChatModelPage.picked(none)?["title"].text == "A")
    }
}

/// The day and time in the middle of a chat.
struct TimesTests {
    private let calendar = Calendar.current
    private func at(_ year: Int, _ month: Int, _ day: Int, _ hour: Int, _ minute: Int = 0) throws -> Date {
        try #require(calendar.date(from: DateComponents(year: year, month: month, day: day, hour: hour, minute: minute)))
    }

    @Test func aLineComesWithANewDayAndAfterAnHourOfSilence() throws {
        let now = try at(2026, 12, 31, 20)
        let eight = try at(2026, 12, 31, 8)
        #expect(Times.line(eight, after: nil, now: now) == "Today \(When.time(eight))")
        #expect(Times.line(eight.addingTimeInterval(3599), after: eight, now: now) == nil)
        #expect(Times.line(eight.addingTimeInterval(3600), after: eight, now: now)?.hasPrefix("Today ") == true)
        #expect(Times.line(try at(2026, 12, 31, 0, 1), after: try at(2026, 12, 30, 23, 59), now: now)?.hasPrefix("Today ") == true)
    }

    @Test func anOlderDayIsADate() throws {
        let now = try at(2026, 12, 31, 0, 5)
        #expect(Times.day(try at(2026, 12, 30, 23), now: now) == "Yesterday")
        let tuesday = Times.day(try at(2026, 12, 29, 9), now: now)
        #expect(tuesday.contains("29") && !tuesday.contains("2026"))
        #expect(Times.day(try at(2025, 12, 29, 9), now: now).contains("2025"))
    }
}

/// What a chat leaves out because a card already says it.
@MainActor struct CardEchoTests {
    private func message(_ id: String, _ body: String, _ blocks: String = "[]") throws -> Message {
        try JSONDecoder().decode(Message.self, from: Data(#"{"messageId":"\#(id)","threadId":"t","threadSeq":1,"author":{"kind":"agent","id":"a"},"kind":"text","body":"\#(body)","createdAt":1,"blocks":\#(blocks)}"#.utf8))
    }

    private func chat(_ messages: [Message]) -> Chat {
        var chat = Chat(threadId: "t")
        chat.rows = messages.map(Chat.Row.saved)
        return chat
    }

    @Test func theEchoOfACardAnswerIsNotDrawn() throws {
        let echo = try message("2", "Yes: go ahead", #"[{"id":"b","type":"card_answer","v":1,"data":{}}]"#)
        #expect(ChatItem.list(chat([try message("1", "I asked you."), echo])).map(\.id) == ["1"])
    }

    @Test func theLinkToAYesIsLeftOutWhileItsCardAsks() throws {
        let link = #"[{"id":"b","type":"link_card","v":1,"data":{"title":"Send it?","target":{"type":"task","id":"tsk_1"}}}]"#
        let asked = chat([try message("1", "I asked you.", link)])
        #expect(ChatItem.list(asked, carded: ["tsk_1"]).first?.endings.isEmpty == true)
        #expect(ChatItem.list(asked).first?.endings.count == 1)
    }
}
