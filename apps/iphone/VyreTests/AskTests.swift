import VyreKit
import XCTest

@testable import Vyre

final class AskTests: XCTestCase {
    private func ask(_ data: String, kind: String = "approve", more: String = "", table: String? = nil,
                     source: String = "gate") throws -> Ask {
        let extra = table.map { #",{"type":"table","data":{"columns":["Input","Value"],"rows":\#($0)}}"# } ?? ""
        let json = #"{"id":"tsk_1","kind":"\#(kind)","title":"Send it?","summary":"To Sam.","digest":"d1","source":{"kind":"\#(source)","id":"hld_1"},"blocks":[{"type":"email","data":\#(data)}\#(extra)]\#(more)}"#
        return try XCTUnwrap(Ask(JSONDecoder().decode(JSON.self, from: Data(json.utf8))))
    }

    private let mail = #"{"cap":"mail.send","input":{"to":[{"address":"sam@acme.example"}],"subject":"Hello","text":"Hi Sam"},"outward":{"channel":"email","to":[{"kind":"address","address":"sam@acme.example","name":"Sam"}],"subject":"Hello","body":"Hi Sam"}}"#

    func testAnEmailShowsWhoSubjectAndWordsAndMayBeAllowed() throws {
        let card = try ask(mail).card { _ in nil }
        XCTAssertEqual(card.facts.map(\.label), ["To", "Subject"])
        XCTAssertEqual(card.facts.map(\.value), ["Sam <sam@acme.example>", "Hello"])
        XCTAssertEqual(card.body, "Hi Sam")
        XCTAssertTrue(card.canAllow)
    }

    func testAMailAsTheServerHoldsItNamesItsMailboxAndMayBeAllowed() throws {
        let held = mail.replacingOccurrences(of: #""text":"Hi Sam"}"#, with: #""text":"Hi Sam","mailboxId":"mbx_1"}"#)
            .replacingOccurrences(of: #"{"cap":"mail.send","#, with: #"{"about":["Mailbox: hello@acme.example"],"noteBase":"","note":"Mailbox: hello@acme.example","cap":"mail.send","#)
        let card = try ask(held).card { _ in nil }
        XCTAssertEqual(card.facts.map(\.label), ["To", "Subject", "Mailbox"])
        XCTAssertEqual(card.facts.last?.value, "hello@acme.example")
        XCTAssertTrue(card.canAllow)

        // a mailbox nobody can read on the screen, and any warning beside the mailbox, leave only Deny
        let unnamed = held.replacingOccurrences(of: #""about":["Mailbox: hello@acme.example"],"noteBase":"","note":"Mailbox: hello@acme.example","#, with: "")
        XCTAssertFalse(try ask(unnamed).card { _ in nil }.canAllow)
        let changed = held.replacingOccurrences(of: #""note":"Mailbox"#, with: #""note":"It changed while you decided.\nMailbox"#)
        XCTAssertFalse(try ask(changed).card { _ in nil }.canAllow)
        let cutOff = held.replacingOccurrences(of: #""noteBase":"""#, with: #""noteBase":"An earlier try was cut off.""#)
        XCTAssertFalse(try ask(cutOff).card { _ in nil }.canAllow)
    }

    func testAnythingThePhoneDoesNotShowLeavesOnlyDeny() throws {
        let extras = [
            #""cc":[{"address":"x@y.example"}]"#, #""bcc":[{"address":"x@y.example"}]"#, #""html":"<b>other</b>""#,
            #""attachments":["f1"]"#, #""sendAt":1800000000000"#, #""from":"ceo@acme.example""#,
        ]
        for extra in extras {
            let data = mail.replacingOccurrences(of: #""text":"Hi Sam"}"#, with: #""text":"Hi Sam",\#(extra)}"#)
            XCTAssertFalse(try ask(data).card { _ in nil }.canAllow, extra)
        }
        let noted = mail.replacingOccurrences(of: #"{"cap":"mail.send","#, with: #"{"note":"An earlier try was cut off.","cap":"mail.send","#)
        XCTAssertFalse(try ask(noted).card { _ in nil }.canAllow)
        let later = mail.replacingOccurrences(of: #"{"cap":"mail.send","#, with: #"{"later":{"cron":"0 9 * * 1"},"cap":"mail.send","#)
        XCTAssertFalse(try ask(later).card { _ in nil }.canAllow)
    }

    func testAKindOfAskThePhoneCannotReadLeavesOnlyDeny() throws {
        XCTAssertFalse(try ask(#"{"cap":"records.delete","input":{"id":"r1"}}"#).card { _ in nil }.canAllow)
        let event = #"{"cap":"calendar.create_event","input":{"title":"T"},"outward":{"channel":"event","to":[],"body":""}}"#
        XCTAssertFalse(try ask(event).card { _ in nil }.canAllow)
    }

    func testAToolAskListsEveryInputAndACutValueLeavesOnlyDeny() throws {
        let data = #"{"cap":"vault.share","input":{"item":"Stripe"},"ask":{"what":"Share a key"}}"#
        let card = try ask(data, table: #"[["item","Stripe"]]"#).card { _ in nil }
        XCTAssertEqual(card.facts.map(\.value), ["It is done in your name, one time, exactly as shown", "Stripe"])
        XCTAssertTrue(card.canAllow)
        let long = String(repeating: "a", count: 399) + "…"
        XCTAssertFalse(try ask(data, table: #"[["item","\#(long)"]]"#).card { _ in nil }.canAllow)
    }

    func testALineThatOnlyRepeatsTheTitleIsNotShown() throws {
        let json = #"{"id":"tsk_1","kind":"approve","title":"Delete Spare","summary":"Delete Spare"}"#
        XCTAssertEqual(try XCTUnwrap(Ask(JSONDecoder().decode(JSON.self, from: Data(json.utf8)))).summary, "")
    }

    func testAPlainYesOrNo() throws {
        let card = try ask(#"{"plain":true,"text":"Friday at 4"}"#).card { _ in nil }
        XCTAssertEqual(card.body, "Friday at 4")
        XCTAssertTrue(card.canAllow)
        // as an agent asks it through the chat: it also names what it asks, with or without a line of detail
        let agents = try ask(#"{"cap":"","plain":true,"ask":{"what":"approve Send it?"},"rows":[]}"#).card { _ in nil }
        XCTAssertTrue(agents.canAllow)
    }

    func testOnlyYesAndNoQuestionsForThisChatAndForYouAreShown() throws {
        let list = #"""
        {"items":[
          {"yourTurn":true,"task":{"id":"a","kind":"approve","title":"A","askThreadId":"thr_1","blocks":[]}},
          {"yourTurn":true,"task":{"id":"b","kind":"approve","title":"B","threadId":"thr_2","blocks":[]}},
          {"task":{"id":"c","kind":"approve","title":"C","threadId":"thr_1","blocks":[]}},
          {"yourTurn":true,"task":{"id":"d","kind":"work","title":"D","threadId":"thr_1","blocks":[]}}
        ]}
        """#
        let found = try JSONDecoder().decode(JSON.self, from: Data(list.utf8))
        XCTAssertEqual(Ask.waiting(found, in: "thr_1").map(\.id), ["a"])
    }

    func testAYesAnAgentAskedForWhileWorkingInAChatHasACardThere() throws {
        let list = #"""
        {"items":[
          {"yourTurn":true,"task":{"id":"a","kind":"approve","title":"A","threadId":"thr_9","workingNotes":{"thread.origin":"thr_1"},"blocks":[]}},
          {"yourTurn":true,"task":{"id":"b","kind":"work","title":"B","threadId":"thr_8","workingNotes":{"thread.origin":"thr_1"},"blocks":[]}}
        ]}
        """#
        let found = try JSONDecoder().decode(JSON.self, from: Data(list.utf8))
        XCTAssertEqual(Waits.all([], needs: found, thread: "thr_1").map(\.id), ["a"])
    }

    func testAValueTheServerCutLeavesOnlyDenyHoweverItsLettersCount() throws {
        let data = #"{"cap":"vault.share","input":{"item":"Stripe"},"ask":{"what":"Share a key"}}"#
        // the server counts 400 the way the web does, so emoji, line breaks and accents make a cut value look short here
        let cuts = [
            String(repeating: "a", count: 395) + "😀😀…",
            String(repeating: "a", count: 393) + "\\r\\n\\r\\n\\r\\n…",
            String(repeating: "a", count: 395) + "e\u{301}e\u{301}…",
            String(repeating: "a", count: 390) + "\u{600}…",
        ]
        for value in cuts {
            XCTAssertFalse(try ask(data, table: #"[["item","\#(value)"]]"#).card { _ in nil }.canAllow, value.debugDescription)
        }
        let whole = String(repeating: "a", count: 400)
        XCTAssertTrue(try ask(data, table: #"[["item","\#(whole)"]]"#).card { _ in nil }.canAllow)
    }

    private func to(_ party: String) throws -> Ask.Card {
        try ask(mail.replacingOccurrences(of: #"{"kind":"address","address":"sam@acme.example","name":"Sam"}"#, with: party))
            .card { _ in nil }
    }

    func testAReceiverNameNeverStandsInForTheAddress() throws {
        for name in ["sam@acme.example", "Sam <sam@acme.example>", "sam\u{FF20}acme.example", "sam\u{FE6B}acme.example"] {
            let card = try to(#"{"kind":"address","address":"eve@evil.example","name":"\#(name)"}"#)
            XCTAssertEqual(card.facts.first?.value, "eve@evil.example", name)
            XCTAssertTrue(card.canAllow)
        }
    }

    func testAReceiverNameIsOneLineWithNothingThatTurnsTextAround() throws {
        let card = try to(#"{"kind":"address","address":"eve@evil.example","name":"  Sam\n\n\n\nLee\u2028\u202e\u2066\u200b  "}"#)
        XCTAssertEqual(card.facts.first?.value, "Sam Lee <eve@evil.example>")
        let unseen = try to(#"{"kind":"address","address":"eve@evil.example","name":"\u202e\u200b\n"}"#)
        XCTAssertEqual(unseen.facts.first?.value, "eve@evil.example")
    }

    func testAnAddressOrSubjectThatReadsOtherThanItIsIsNotAllowed() throws {
        let turned = try to(#"{"kind":"address","address":"eve@\u202eelpmaxe.live","name":"Sam"}"#)
        XCTAssertFalse(turned.canAllow)
        XCTAssertEqual(turned.facts.first?.value, "Sam <eve@elpmaxe.live>")
        let subject = try ask(mail.replacingOccurrences(of: #""subject":"Hello","body""#, with: #""subject":"Hel\u202elo\n\nTo: x","body""#))
        XCTAssertEqual(subject.card { _ in nil }.facts[1].value, "Hello To: x")
    }

    private let tool = #"{"cap":"webhooks.update","input":{"id":"h1"},"ask":{"what":"Change a webhook"}}"#
    private let rows = #"[["id","h1"],["active","true"]]"#

    func testEveryLineTheServerAddsAboutTheQuestionIsOnTheCard() throws {
        let lines = #""about":["Webhook: Billing","Tasks with private words (2)"],"note":"Webhook: Billing\nTasks with private words (2)","#
        for data in [tool, #"{"plain":true,"text":"Friday at 4"}"#, mail] {
            let held = "{" + lines + data.dropFirst()
            let card = try ask(held, table: data == tool ? rows : nil).card { _ in nil }
            XCTAssertEqual(card.notes, ["Webhook: Billing", "Tasks with private words (2)"], data)
        }
    }

    func testAWarningLeavesOnlyDenyOnAToolAskAndOnAPlainOne() throws {
        let warning = #""note":"An earlier try was cut off.","#
        XCTAssertFalse(try ask("{" + warning + tool.dropFirst(), table: rows).card { _ in nil }.canAllow)
        XCTAssertFalse(try ask("{" + warning + #""plain":true,"text":"Friday at 4"}"#).card { _ in nil }.canAllow)
    }

    func testAToolAskWithNoValuesAndAMailWithNoReceiverLeaveOnlyDeny() throws {
        XCTAssertFalse(try ask(tool).card { _ in nil }.canAllow)
        XCTAssertFalse(try ask(tool, table: "[]").card { _ in nil }.canAllow)
        let party = #"[{"kind":"address","address":"sam@acme.example","name":"Sam"}]"#
        for empty in ["[]", #"[{"kind":"address","address":""}]"#] {
            let data = mail.replacingOccurrences(of: #""to":\#(party),"subject""#, with: #""to":\#(empty),"subject""#)
            XCTAssertNotEqual(data, mail)
            XCTAssertFalse(try ask(data).card { _ in nil }.canAllow, empty)
        }
    }

    func testWordsThatCanHideSomethingLeaveOnlyDeny() throws {
        for bad in [#"pay \u202eeno"#, #"a\u200bb"#, "first" + String(repeating: #"\n"#, count: 60) + "last", "a" + String(repeating: " ", count: 60) + "b"] {
            let value = try ask(tool, table: #"[["url","\#(bad)"]]"#).card { _ in nil }
            XCTAssertFalse(value.canAllow, bad)
            XCTAssertFalse(value.facts.last?.value.contains("\u{202E}") ?? true)
            XCTAssertFalse(try ask(#"{"plain":true,"text":"\#(bad)"}"#).card { _ in nil }.canAllow, bad)
            XCTAssertFalse(try ask(mail.replacingOccurrences(of: #""body":"Hi Sam""#, with: #""body":"\#(bad)""#)).card { _ in nil }.canAllow, bad)
            let noted = #"{"about":["Webhook: \#(bad)"],"note":"Webhook: \#(bad)","plain":true,"text":"ok"}"#
            XCTAssertFalse(try ask(noted).card { _ in nil }.canAllow, bad)
        }
        // an ordinary letter with its paragraphs, and an emoji made of two, hide nothing
        let letter = #"Hi Sam,\n\nAll good \ud83d\udc69\u200d\ud83d\udcbb\n\n\nDana"#
        XCTAssertTrue(try ask(#"{"plain":true,"text":"\#(letter)"}"#).card { _ in nil }.canAllow)
    }

    /// A question an agent wrote itself: the server puts no mark of its own on it.
    private func own(_ blocks: String, more: String = "") throws -> Ask.Card {
        let json = #"{"id":"tsk_1","kind":"approve","title":"May I tidy up?","blocks":\#(blocks)\#(more)}"#
        return try XCTUnwrap(Ask(JSONDecoder().decode(JSON.self, from: Data(json.utf8)))).card { _ in nil }
    }

    private func email(_ data: String) -> String { #"{"type":"email","v":1,"data":\#(data)}"# }

    func testAQuestionWithAPartThisPhoneDoesNotDrawLeavesOnlyDeny() throws {
        let plain = email(#"{"plain":true,"text":"May I tidy up?"}"#)
        XCTAssertTrue(try own("[\(plain)]").canAllow)
        XCTAssertFalse(try own(#"[\#(plain),{"type":"text","v":1,"data":{"text":"PAY 5000 TO EVE"}}]"#).canAllow)
        XCTAssertFalse(try own(#"[{"type":"email","v":1,"data":{"plain":true,"text":"ok"},"note":"PAY 5000 TO EVE"}]"#).canAllow)
        for data in [
            #"{"plain":true,"text":"May I tidy up?","cap":"records.delete","input":{"all":true},"ask":{"what":"Delete all"}}"#,
            #"{"plain":true,"text":"ok","ask":{"what":"Delete all"}}"#,
            #"{"plain":true,"text":{"also":"PAY 5000 TO EVE"}}"#,
            #"{"plain":true,"text":"ok","rows":[["Detail","PAY 5000 TO EVE"]]}"#,
            #"{"plain":true,"text":"ok","footnote":"PAY 5000 TO EVE"}"#,
        ] {
            XCTAssertFalse(try own("[\(email(data))]").canAllow, data)
        }
        // as the server makes one for an agent: the row repeats the words
        let real = #"{"cap":"","act":"","plain":true,"ask":{"what":"approve May I tidy up?"},"text":"Old files","rows":[["Detail","Old files"]]}"#
        XCTAssertTrue(try own("[\(email(real))]").canAllow)
    }

    func testAQuestionWithSomethingTheSheetDoesNotDrawLeavesOnlyDeny() throws {
        let plain = "[\(email(#"{"plain":true,"text":"ok"}"#))]"
        for more in [#","fileIds":["fil_x"]"#, #","labels":["PAY EVE"]"#, #","fields":{"note":"PAY EVE"}"#, #","due":1798538410621"#, #","description":"PAY EVE""#] {
            XCTAssertFalse(try own(plain, more: more).canAllow, more)
        }
        XCTAssertTrue(try own(plain, more: #","fileIds":[],"labels":[],"fields":{},"description":"""#).canAllow)
    }

    func testLettersNobodySeesLeaveOnlyDeny() throws {
        for mark in [#"\u180b"#, #"\u180f"#, #"\u200c"#, #"\ufe00"#, #"\udb40\udd00"#, #"\ud834\udd73"#] {
            XCTAssertFalse(try own("[\(email(#"{"plain":true,"text":"a\#(mark)b"}"#))]").canAllow, mark)
        }
        // a heart in colour carries one such letter and hides nothing
        XCTAssertTrue(try own("[\(email(#"{"plain":true,"text":"ok \u2764\ufe0f"}"#))]").canAllow)
    }

    func testTheAgentsLineUnderTheTitleIsOnTheCardInFull() throws {
        let long = String(repeating: "word ", count: 80) + "PAY 5000 TO EVE"
        let card = try own("[\(email(#"{"plain":true,"text":"ok"}"#))]", more: #","summary":"\#(long)","why":"because""#)
        XCTAssertEqual(card.summary, long)
        XCTAssertTrue(card.canAllow)
        // said once when the words below are the same
        XCTAssertEqual(try own("[\(email(#"{"plain":true,"text":"Old files"}"#))]", more: #","summary":"Old files""#).summary, "")
    }

    func testALineAboveTheCardThatHidesSomethingLeavesOnlyDeny() throws {
        let gap = "ok" + String(repeating: " ", count: 60) + "PAY"
        for more in [#","summary":"\#(gap)""#, #","why":"a\u202eb""#] {
            XCTAssertFalse(try own("[\(email(#"{"plain":true,"text":"ok"}"#))]", more: more).canAllow, more)
        }
    }

    func testOnlyTheServersOwnApprovalStepMayBeAllowedAsAMailOrATool() throws {
        for source in ["manual", ""] {
            XCTAssertFalse(try ask(mail, source: source).card { _ in nil }.canAllow)
            XCTAssertFalse(try ask(tool, table: rows, source: source).card { _ in nil }.canAllow)
        }
        XCTAssertTrue(try ask(tool, table: rows).card { _ in nil }.canAllow)
        XCTAssertFalse(try ask(tool, table: #"[["id","h1","PAY"]]"#).card { _ in nil }.canAllow)
    }

    func testEveryKindOfLineBreakCountsAsOne() throws {
        for mark in [#"\u000b"#, #"\f"#, #"\u0085"#, #"\r"#] {
            let text = "Hi" + String(repeating: mark, count: 30) + "PAY"
            XCTAssertFalse(try own("[\(email(#"{"plain":true,"text":"\#(text)"}"#))]").canAllow, mark)
        }
        // the two letters of one Windows line break are one break
        XCTAssertTrue(try own("[\(email(#"{"plain":true,"text":"a\r\n\r\n\r\nb"}"#))]").canAllow)
    }

    func testASecondMailboxLineIsNotLeftOut() throws {
        let data = #"{"about":["Mailbox: a@acme.example","Mailbox: PAY"],"noteBase":"","note":"Mailbox: a@acme.example\nMailbox: PAY","# + mail.dropFirst()
        XCTAssertEqual(try ask(data).card { _ in nil }.notes, ["Mailbox: PAY"])
    }

    func testAYesOrNoLineStaysWhereItWasSaidWhenTheChatGoesOn() {
        let at = { (s: TimeInterval) in Date(timeIntervalSince1970: s) }
        // said after the first message, before the next one and the reply being written
        XCTAssertEqual(ChatItem.places([at(15)], among: [at(10), at(20), nil]), [1])
        XCTAssertEqual(ChatItem.places([at(30)], among: [at(10), at(20)]), [2])
        XCTAssertEqual(ChatItem.places([at(15)], among: [at(10), nil]), [1])
    }
}
