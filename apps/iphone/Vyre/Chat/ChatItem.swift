import SwiftUI
import VyreKit

/// One row, with what depends on its neighbours worked out once.
struct ChatItem: Identifiable {
    let row: Chat.Row
    /// The day and time over it: on the first message of a day, and after a long silence.
    let line: String?
    /// The newest answer of an agent has its buttons in view; older ones on a long press.
    let newestAnswer: Bool
    /// The words this one answers.
    let quoted: String?
    /// How its work ended, when it did not simply answer.
    var endings: [Ending] = []
    /// What it asks of a person: questions and plans.
    var asked: [Part] = []
    var id: String { row.id }

    var at: Date? {
        switch row {
        case .saved(let message): When.date(message.createdAt)
        case .unsent(let unsent): unsent.writtenAt
        case .writing: nil
        }
    }

    /// An agent that has not said a word yet draws nothing here.
    var silent: Bool { if case .writing(let turn) = row { turn.text.isEmpty && !turn.ended } else { false } }

    static func list(_ chat: Chat?, me: String = "", carded: Set<String> = [], name: (String) -> String? = { _ in nil }) -> [ChatItem] {
        guard let chat else { return [] }
        var bodies: [String: String] = [:]
        var newest: String?
        let saved = chat.rows.compactMap { row in if case .saved(let message) = row { message } else { nil } }
        let overtaken = Overtaken(saved)
        for message in saved {
            bodies[message.messageId] = message.body
            if message.author.kind == "agent", !message.body.isEmpty { newest = message.messageId }
        }
        var last: Date?
        let echoes = Answered.echoes(chat.rows)
        return chat.rows.compactMap { row in
            guard case .saved(let message) = row else {
                guard case .unsent(let unsent) = row else { return ChatItem(row: row, line: nil, newestAnswer: false, quoted: nil) }
                // it has its line at once, so nothing jumps when the server has it
                defer { last = unsent.writtenAt }
                return ChatItem(row: row, line: Times.line(unsent.writtenAt, after: last), newestAnswer: false, quoted: nil)
            }
            if echoes.contains(message.messageId) { return nil }
            // the line a card's answer is echoed in, for places that draw no card. The card says it here.
            if (message.blocks ?? []).contains(where: { $0.type == "card_answer" }) { return nil }
            let ends = endings(message, overtaken, carded, me, name)
            let asked = (message.blocks ?? []).filter { $0.question != nil || $0.plan != nil }
            // work that said nothing and did nothing to see, or a try that a newer one took the place of
            let replaced = (message.blocks ?? []).contains { overtaken.gone.contains($0.id) }
            // an ask that still waits shows in the card above the box, not as an empty message
            let told = asked.contains { $0.question?.open == false || $0.plan?.open == false }
            if message.body.isEmpty, message.files.isEmpty, ends.isEmpty, !told, replaced || ((message.steps ?? []).isEmpty && message.stepCount == 0) { return nil }
            // a turn that only stopped to ask: the card, and later its one line, say what it did
            let parked = !(message.steps ?? []).isEmpty && (message.steps ?? []).allSatisfy { $0.state == "waiting" }
            if parked, message.body.isEmpty, message.files.isEmpty, ends.isEmpty, asked.isEmpty { return nil }
            let at = When.date(message.createdAt)
            defer { last = at }
            return ChatItem(
                row: row, line: Times.line(at, after: last), newestAnswer: message.messageId == newest,
                quoted: message.replyTo.flatMap { bodies[$0] },
                endings: ends, asked: asked)
        }
    }

    /// The link an agent's message carries to a yes it asked for. While the card asks it, and once it is answered here, the question is said once.
    private static func asks(_ part: Part, among carded: Set<String>) -> Bool {
        part.type == "link_card" && part.data?["target"]["type"].text == "task" && carded.contains(part.data?["target"]["id"].text ?? "")
    }

    /// Where each line kept on this phone goes: before the first row that came after it, else at the end. A row not yet saved counts as later.
    static func places(_ lines: [Date], among rows: [Date?]) -> [Int] {
        lines.map { at in rows.firstIndex { ($0 ?? .distantFuture) > at } ?? rows.count }
    }

    private static func endings(_ message: Message, _ overtaken: Overtaken, _ carded: Set<String>, _ me: String, _ name: (String) -> String?) -> [Ending] {
        (message.blocks ?? []).filter { !overtaken.gone.contains($0.id) && !asks($0, among: carded) }.compactMap { part in
            guard let ending = Ending(part, me: me, name: name, clock: When.time) else { return part.line.map(Ending.line) }
            if case .failed(var failure) = ending, overtaken.past.contains(part.id) {
                failure.turnId = nil
                return .failed(failure)
            }
            return ending
        }
    }
}
