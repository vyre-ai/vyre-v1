import SwiftUI
import VyreKit

/// A chat by its id: one from the list, one that is not on the list, or one that was started here a moment ago.
struct ChatPlace: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let id: String
    /// The one the server knows, once a chat started here has it.
    @State private var real: String?
    @State private var found = Look()

    var body: some View {
        let threadId = real ?? id
        Group {
            if let row = model.row(threadId) ?? ChatRow(thread: found.answer?["thread"]) ?? starting {
                ChatView(session: here.session, account: here.account, row: row)
            } else if case .refused(let words) = found.failed {
                ContentUnavailableView(words, systemImage: "bubble.left")
            } else {
                NotHere()
                    .font(.subheadline).foregroundStyle(Theme.ink3)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(Theme.floor.ignoresSafeArea())
        .task(id: id) {
            guard Opening.isPlace(id) else { return }
            for await chat in await here.session.chat(id) where chat.threadId != id { real = chat.threadId }
        }
        .task(id: threadId) {
            guard !Opening.isPlace(threadId), model.row(threadId) == nil else { return }
            for await next in await here.session.look("threads.get", ["threadId": .string(threadId)]) { found = next }
        }
    }

    /// The server does not know it yet, so it has no name and nobody's words but the person's own.
    private var starting: ChatRow? {
        guard Opening.isPlace(id), let opening = here.startedWith[id] else { return nil }
        return ChatRow(
            threadId: real ?? id, kind: "chat", title: "", agents: opening.agentIds, people: opening.people + [opening.personId].compactMap(\.self), lastAt: 0)
    }
}

extension ChatRow {
    /// From `threads.get` and `threads.list`, which say it in other words than the chat list.
    init?(thread: JSON?) {
        guard let thread, !thread["threadId"].text.isEmpty else { return nil }
        self.init(
            threadId: thread["threadId"].text, kind: thread["kind"].text, title: thread["title"].text,
            preview: thread["preview"].text.isEmpty ? nil : thread["preview"].text,
            agents: thread["agents"].list.map { $0["agentId"].text }.filter { !$0.isEmpty },
            people: thread["members"].list.filter { $0["kind"].text == "person" }.map { $0["id"].text },
            unread: thread["unread"].count, working: thread["working"].isTrue,
            lastAt: thread["lastMessageAt"].number ?? thread["createdAt"].number ?? 0)
    }
}
