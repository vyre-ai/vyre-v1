import Foundation

/// Any answer of the server, read by hand where its shape depends on what was asked.
indirect enum JSON: Decodable, Sendable {
    case null, bool(Bool), number(Double), string(String), array([JSON]), object([String: JSON])

    init(from decoder: Decoder) throws {
        let value = try decoder.singleValueContainer()
        if value.decodeNil() {
            self = .null
        } else if let it = try? value.decode(Bool.self) {
            self = .bool(it)
        } else if let it = try? value.decode(Double.self) {
            self = .number(it)
        } else if let it = try? value.decode(String.self) {
            self = .string(it)
        } else if let it = try? value.decode([JSON].self) {
            self = .array(it)
        } else {
            self = .object(try value.decode([String: JSON].self))
        }
    }

    subscript(key: String) -> JSON {
        if case .object(let fields) = self { return fields[key] ?? .null }
        return .null
    }

    var text: String {
        if case .string(let it) = self { return it }
        return ""
    }
    var list: [JSON] {
        if case .array(let it) = self { return it }
        return []
    }
    var keys: Set<String> {
        if case .object(let fields) = self { return Set(fields.keys) }
        return []
    }
    /// Nothing there, or words: anything else in a place for words would not be drawn.
    var isWords: Bool {
        switch self {
        case .null, .string: true
        default: false
        }
    }
    /// Nothing there: no value, or an empty text, list or set of fields.
    var isEmpty: Bool {
        switch self {
        case .null: true
        case .string(let it): it.isEmpty
        case .array(let it): it.isEmpty
        case .object(let it): it.isEmpty
        default: false
        }
    }
    var isTrue: Bool {
        if case .bool(true) = self { return true }
        return false
    }
}

/// A yes or no that waits for this person: an agent wants to do something and may not on its own.
struct Ask: Identifiable, Sendable {
    let id: String
    let title: String
    let summary: String
    let why: String
    /// Says what was read; the server refuses a yes to anything that has changed since.
    let digest: String?
    private let blocks: [JSON]
    /// Made by the server's own approval step. An agent can not give its question this mark.
    private let fromServer: Bool
    /// The question has a file, a label, a note, a date or a description, and the phone draws none of them.
    private let carriesMore: Bool
    /// One of the lines above the card was not written as it reads.
    private let linesHide: Bool

    init?(_ task: JSON) {
        guard task["kind"].text == "approve", !task["id"].text.isEmpty else { return nil }
        id = task["id"].text
        // an agent writes these, so nothing in them may turn text around or push words out of sight
        title = Self.oneLine(task["title"].text)
        summary = task["summary"].text == task["title"].text ? "" : Self.oneLine(task["summary"].text)
        why = Self.oneLine(task["why"].text)
        digest = task["digest"].text.isEmpty ? nil : task["digest"].text
        blocks = task["blocks"].list
        fromServer = task["source"]["kind"].text == "gate"
        carriesMore = ["fileIds", "labels", "fields", "due", "description"].contains { !task[$0].isEmpty }
        linesHide = ["title", "summary", "why"].contains { Self.hides(task[$0].text) || !task[$0].isWords }
    }

    /// The asks of `tasks.needs_you` that belong to this chat and are this person's to answer.
    static func waiting(_ found: JSON, in threadId: String) -> [Ask] {
        found["items"].list.compactMap { item in
            let task = item["task"]
            guard item["yourTurn"].isTrue, task["threadId"].text == threadId || task["askThreadId"].text == threadId
            else { return nil }
            return Ask(task)
        }
    }

    struct Fact: Sendable {
        let label: String
        let value: String
    }

    /// What the review sheet shows. A yes is offered only when this is all of what would happen.
    struct Card: Sendable {
        /// The agent's own line under the title, when the body does not already say it.
        var summary = ""
        var facts: [Fact] = []
        var body = ""
        var canAllow = false
        /// What the server says about the question, line by line.
        var notes: [String] = []
    }

    /// What each call may carry and still be shown whole. Anything more (a copy, a file, another sender) is not.
    private static let shownInputs: [String: Set<String>] = [
        "mail.send": ["to", "subject", "text", "idempotencyKey"],
        "telephony.send_sms": ["to", "body", "idempotencyKey"],
        "twilio.sms.send": ["to", "body", "idempotencyKey"],
        "chat.message_person": ["to", "body", "idempotencyKey"],
    ]

    /// Text from outside as one line: nothing that takes no room or turns text around (UNSEEN in lib/clean-mail.ts), and no run of spaces or line breaks that pushes the rest out of sight.
    private static func oneLine(_ text: String) -> String {
        var clean = String.UnicodeScalarView()
        for scalar in text.unicodeScalars {
            if scalar.properties.isWhitespace || scalar == "\u{2800}" {
                if clean.last != " " { clean.append(" ") }
            } else if !unseen.contains(where: { $0.contains(scalar.value) }) {
                clean.append(scalar)
            }
        }
        return String(clean).trimmingCharacters(in: .whitespaces)
    }

    private static let unseen: [ClosedRange<UInt32>] = [
        0x00...0x1F, 0x7F...0x9F, 0xAD...0xAD, 0x34F...0x34F, 0x61C...0x61C, 0x115F...0x1160, 0x17B4...0x17B5, 0x180B...0x180F,
        0x200B...0x200C, 0x200E...0x200F, 0x202A...0x202E, 0x2060...0x206F, 0x3164...0x3164, 0xFE00...0xFE0E, 0xFEFF...0xFEFF, 0xFFA0...0xFFA0,
        0xFFF9...0xFFFB, 0x13430...0x1343F, 0x1BCA0...0x1BCA3, 0x1D159...0x1D159, 0x1D173...0x1D17A, 0xE0000...0xE007F, 0xE0100...0xE01EF,
    ]

    /// Letters that would not be read as they are: something unseen or turned around, or a gap long enough to push the rest off the screen.
    private static func hides(_ text: String) -> Bool {
        var breaks = 0, spaces = 0
        // every mark that starts a new line on the screen; "\r\n" is one of them, not two
        for scalar in text.replacingOccurrences(of: "\r\n", with: "\n").unicodeScalars {
            if "\n\r\u{0B}\u{0C}\u{85}\u{2028}\u{2029}".unicodeScalars.contains(scalar) {
                breaks += 1
                spaces = 0
            } else if scalar.properties.isWhitespace || scalar == "\u{2800}" {
                spaces += 1
            } else if unseen.contains(where: { $0.contains(scalar.value) }) {
                return true
            } else {
                breaks = 0
                spaces = 0
            }
            if breaks > 4 || spaces > 40 { return true }
        }
        return false
    }

    /// The words as they are when they hide nothing, else in one clean line, so that what was hidden shows.
    private static func readable(_ text: String) -> String { hides(text) ? oneLine(text) : text }

    /// A plain "may I" as the server makes it for an agent, with nothing on it that this phone does not draw.
    private func isWholePlain(_ data: JSON) -> Bool {
        let what = Self.oneLine(data["ask"]["what"].text)
        let rows = data["rows"].list
        return data.keys.isSubset(of: ["plain", "text", "rows", "cap", "act", "ask", "about", "note", "noteBase", "later"])
            && data["ask"].keys.isSubset(of: ["what"])
            && ["", "approve \(title)", "review \(title)"].contains(what)
            && data["cap"].text.isEmpty && data["act"].text.isEmpty
            && [data["cap"], data["act"], data["text"], data["note"], data["noteBase"], data["ask"]["what"]].allSatisfy(\.isWords)
            && data["about"].list.allSatisfy(\.isWords)
            // the one row the server adds only repeats the words
            && (rows.isEmpty || (rows.count == 1 && rows[0].list.map(\.text) == ["Detail", data["text"].text]))
    }

    func card(name: (String) -> String?) -> Card {
        let data = blocks.first?["data"] ?? .null
        // The server's note holds two things: what the call points at (`about`, plain facts that can be shown) and warnings. A warning, or a later time, leaves only Deny.
        let about = data["about"].list.map(\.text)
        let warned = !data["noteBase"].text.isEmpty || data["note"].text != about.joined(separator: "\n")
        let held = warned || !data["later"].keys.isEmpty
        var card = Card()
        // everything the server says the call points at is read before a yes (the mailbox of a mail has its own row)
        let mailboxLine = data["cap"].text == "mail.send" ? about.firstIndex { $0.hasPrefix("Mailbox: ") } : nil
        card.notes = about.enumerated().filter { $0.offset != mailboxLine }.map { Self.readable($0.element) }
        var hidden = linesHide || about.contains(where: Self.hides)
        // every part of the question must be one this card draws: a second block, or a field nobody reads, could say anything
        let isPlain = data["plain"].isTrue
        let isTool = !isPlain && !data["ask"]["what"].text.isEmpty
        let parts = isTool ? 2 : 1
        let whole = blocks.count == parts && blocks.allSatisfy { $0.keys.isSubset(of: ["type", "v", "data"]) }
            && (!isTool || blocks[1]["type"].text == "table")
        // an agent's plain "may I": its words are all there is
        if isPlain {
            hidden = hidden || Self.hides(data["text"].text)
            card.body = Self.readable(data["text"].text)
            card.canAllow = !held && isWholePlain(data)
        } else if isTool {
            let rows = blocks.first { $0["type"].text == "table" }?["data"]["rows"].list ?? []
            card.facts = [Fact(label: "Runs as", value: "You, once, exactly as shown")]
                + rows.map { Fact(label: Self.readable($0.list.first?.text ?? ""), value: Self.readable($0.list.last?.text ?? "")) }
            hidden = hidden || rows.contains { row in row.list.contains { Self.hides($0.text) } }
            // the server ends a value it cut with "…", and a cut value was not read. Counting letters does not work: it counts them another way
            card.canAllow = fromServer && !held && !rows.isEmpty
                && rows.allSatisfy { $0.list.count == 2 && $0.list.allSatisfy(\.isWords) && $0.list[1].text.unicodeScalars.last != "…" }
        } else if !data["outward"]["channel"].text.isEmpty {
            let out = data["outward"]
            // an address that reads other than it is was not read
            let honest = out["to"].list.allSatisfy { Self.oneLine($0["address"].text) == $0["address"].text }
            let to = out["to"].list.map { party -> String in
                let address = Self.oneLine(party["address"].text)
                let called = Self.oneLine(party["name"].text.isEmpty ? name(party["id"].text) ?? "" : party["name"].text)
                // a name written like an address never stands beside the real one, as on the web (posesAsAddress, lib/outward.ts)
                if called.isEmpty || (!address.isEmpty && called.unicodeScalars.contains { "@\u{FF20}\u{FE6B}".unicodeScalars.contains($0) }) { return address }
                return address.isEmpty ? called : "\(called) <\(address)>"
            }
            card.facts = [Fact(label: "To", value: to.joined(separator: ", "))]
            if !out["subject"].text.isEmpty { card.facts.append(Fact(label: "Subject", value: Self.oneLine(out["subject"].text))) }
            hidden = hidden || Self.hides(out["body"].text)
            card.body = Self.readable(out["body"].text)
            var shown = Self.shownInputs[data["cap"].text]
            // the mailbox a mail leaves from is shown by its address, and only then counts as read
            let mailbox = about.first { $0.hasPrefix("Mailbox: ") }
            if data["cap"].text == "mail.send", let mailbox {
                card.facts.append(Fact(label: "Mailbox", value: String(mailbox.dropFirst("Mailbox: ".count))))
                shown?.insert("mailboxId")
            }
            card.canAllow = fromServer && !held && honest && !to.isEmpty && !to.contains("")
                && shown.map { data["input"].keys.isSubset(of: $0) } == true
        }
        card.canAllow = card.canAllow && whole && !hidden && !carriesMore
        if Self.oneLine(card.body) != summary { card.summary = summary }
        return card
    }
}
