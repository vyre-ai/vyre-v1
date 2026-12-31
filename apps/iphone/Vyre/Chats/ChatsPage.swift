import SwiftUI
import VyreKit

/// All chats of the person, newest first, by day.
struct ChatsPage: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    @State private var starting: [Unsent] = []

    var body: some View {
        MainPage(title: "Chats") {
            if let list = model.list {
                let groups = [("Starred", list.starred), ("Today", list.today), ("Yesterday", list.yesterday), ("Earlier", list.earlier)]
                    .filter { !$0.1.isEmpty }
                if groups.isEmpty && starting.isEmpty {
                    Text("No chats yet. The plus starts one.").font(.subheadline).foregroundStyle(Theme.ink3).padding(22)
                }
                StartingRows(starting: starting)
                ForEach(groups, id: \.0) { title, rows in
                    Heading(title)
                    // only what is near the screen is made: a long list stays quick
                    LazyVStack(spacing: 0) {
                        ForEach(rows) { row in
                            if row.id != rows.first?.id { Hair() }
                            ChatLine(row: row)
                        }
                    }
                }
            } else {
                NotHere()
                    .font(.subheadline).foregroundStyle(Theme.ink3).padding(22)
            }
        }
        .task(id: model.list) { starting = await here.session.allUnsent().filter { Opening.isPlace($0.threadId) } }
    }
}

/// Chats that were started here and are not on the server yet.
private struct StartingRows: View {
    @Environment(Here.self) private var here
    let starting: [Unsent]

    var body: some View {
        ForEach(starting) { item in
            Button {
                // after a new start of the app only the message knows who the chat is with
                if here.startedWith[item.threadId] == nil { here.startedWith[item.threadId] = item.opening }
                here.go(.chat(item.threadId))
            } label: {
                Line(title: item.body, note: "Not sent yet", amber: item.state != .waiting) { Square(symbol: "clock") }
            }
            .buttonStyle(RowPress())
        }
    }
}

/// One chat in any list: who, what it is called, the last words or the question that waits.
struct ChatLine: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let row: ChatRow

    var body: some View {
        let ask = here.ask(in: row.threadId)
        let works = row.working || here.working.json["working"].list.contains { $0["threadId"].text == row.threadId }
        Button { here.go(.chat(row.threadId)) } label: {
            Line(
                title: model.title(row) ?? " ", note: ask.map { Ask($0)?.title ?? $0["title"].text } ?? row.preview ?? model.who(row),
                time: works ? "now" : When.short(When.date(row.lastAt)), amber: ask != nil
            ) {
                Color.clear.frame(width: 42, height: 42)
            } end: {
                if row.unread > 0, !works { Circle().fill(Theme.ink).frame(width: 9, height: 9).accessibilityLabel("Unread") }
            }
        }
        .buttonStyle(RowPress())
        // the face is a press of its own and opens the card
        .overlay(alignment: .leading) {
            let mark = ChatMark(row: row, state: ask != nil ? .needs : works ? .working : .idle)
            Button { open() } label: { mark.frame(width: 62, height: 58).contentShape(Rectangle()) }
                .buttonStyle(Shrink()).padding(.leading, 10)
                .accessibilityLabel(row.agents.first.map { model.name(Party(kind: "agent", id: $0)) } ?? "Card")
        }
    }

    private func open() {
        if let agent = row.agents.first {
            here.show(.agent(agent))
        } else if row.kind != "channel", let person = row.people?.first(where: { $0 != here.account.personId }) {
            here.show(.person(person))
        } else {
            here.go(.chat(row.threadId))
        }
    }
}

/// Who a chat is with: the agent's face, the other person, or the first letter of its name.
struct ChatMark: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let row: ChatRow
    var state = FaceState.idle
    var size: CGFloat = 42

    var body: some View {
        if let agent = row.agents.first {
            AgentFace(id: agent, size: size, state: state)
        } else if let other = row.people?.first(where: { $0 != here.account.personId }) {
            PersonMark(id: other, name: model.name(Party(kind: "person", id: other)), size: size)
        } else {
            Square(symbol: "number", size: size)
        }
    }
}
