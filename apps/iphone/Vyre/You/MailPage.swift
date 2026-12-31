import SwiftUI
import VyreKit

/// The newest letters of every mailbox this person may read, one row for each conversation.
struct MailPage: View {
    @Environment(Here.self) private var here
    @State private var boxes = Answer("mail.mailbox.list", ["scope": "all", "limit": 50])
    @State private var letters = Answer("mail.message.list", ["limit": 100])

    var body: some View {
        let threads = Self.newest(letters.json["messages"].list)
        PlainPage(title: "Mail") {
            if boxes.known, boxes.json["mailboxes"].list.isEmpty {
                Text("No mailbox is connected. Connect one in Vyre on your computer.").font(.subheadline).foregroundStyle(Theme.ink3).padding(.horizontal, 22).padding(.vertical, 10)
            } else if threads.isEmpty {
                Calm(answer: letters, empty: "No mail.")
            }
            ForEach(Self.days(threads), id: \.0) { day, rows in
                Heading(day)
                LazyVStack(spacing: 0) {
                    ForEach(rows, id: \.["id"].text) { letter in
                        if letter != rows.first { Hair() }
                        Button { here.go(.page(.letters(letter["threadId"].text, letter["subject"].text))) } label: {
                            Line(
                                title: Self.other(letter), note: letter["subject"].text.isEmpty ? letter["snippet"].text : letter["subject"].text,
                                time: When.time(When.date(letter["sentAt"].number ?? 0))
                            ) { PersonMark(id: Self.other(letter), name: Self.other(letter)) }
                        }
                        .buttonStyle(RowPress())
                    }
                }
            }
        }
        .follows(here.session, boxes, letters)
    }

    static func newest(_ letters: [JSON]) -> [JSON] {
        var seen = Set<String>()
        return letters.filter { $0["status"].text != "draft" }.sorted { ($0["sentAt"].number ?? 0) > ($1["sentAt"].number ?? 0) }
            .filter { seen.insert($0["threadId"].text).inserted }
    }

    static func days(_ letters: [JSON]) -> [(String, [JSON])] {
        var days: [(String, [JSON])] = []
        for letter in letters {
            let day = When.day(When.date(letter["sentAt"].number ?? 0))
            if days.last?.0 == day { days[days.count - 1].1.append(letter) } else { days.append((day, [letter])) }
        }
        return days
    }

    /// The one on the other side: who wrote it, or to whom it went.
    static func other(_ letter: JSON) -> String {
        let one = letter["direction"].text == "out" ? letter["to"].list.first ?? .null : letter["from"]
        return one["name"].text.nonEmpty ?? one["address"].text
    }
}

/// One conversation, as words. Pictures and pages from outside are not loaded.
struct LettersPage: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let id: String
    let subject: String
    @State private var answer: Answer

    init(id: String, subject: String) {
        (self.id, self.subject) = (id, subject)
        _answer = State(initialValue: Answer("mail.thread.get", ["threadId": .string(id)]))
    }

    var body: some View {
        let letters = answer.json["messages"].list
        PlainPage(title: subject.isEmpty ? "No subject" : subject) {
            if letters.isEmpty { Calm(answer: answer, empty: "Nothing in here.") }
            ForEach(letters, id: \.["id"].text) { letter in
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Text(verbatim: letter["from"]["name"].text.nonEmpty ?? letter["from"]["address"].text).font(.subheadline.weight(.semibold))
                        Spacer(minLength: 8)
                        Text(When.short(When.date(letter["at"].number ?? 0))).font(.footnote).foregroundStyle(Theme.ink3)
                    }
                    Text(verbatim: letter["from"]["address"].text).font(.footnote).foregroundStyle(Theme.ink3)
                    // exactly the letters, never drawn as formatting: it comes from outside
                    Text(verbatim: letter["body"].text.trimmed).textSelection(.enabled)
                    if !letter["attachments"].list.isEmpty {
                        Label(letter["attachments"].list.map { $0["name"].text }.joined(separator: ", "), systemImage: "paperclip")
                            .font(.footnote).foregroundStyle(Theme.ink3)
                    }
                }
                .foregroundStyle(Theme.ink)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(18).card().padding(.horizontal, 16).padding(.vertical, 6)
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            Button("Ask an agent about it") {
                model.drafts[NewPage.key] = "About the mail \"\(subject)\": "
                here.new()
            }.buttonStyle(Wide())
                .padding(.horizontal, 16).padding(.vertical, 8)
        }
        .follows(here.session, answer)
    }
}
