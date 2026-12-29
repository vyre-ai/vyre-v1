import SwiftUI
import VyreKit

struct ChatView: View {
    @Environment(AppModel.self) private var model
    let session: Session
    let account: Account
    let row: ChatRow
    @State private var chat: Chat?
    @State private var speaker = Speaker()
    @State private var asks: [Ask] = []
    @State private var reviewing: Ask?
    @State private var notDone: String?

    var body: some View {
        ScrollViewReader { scroll in
            ScrollView {
                LazyVStack(spacing: 20) {
                    if chat?.hasOlder == true {
                        ProgressView().onAppear { older(scroll) }
                    }
                    ForEach(rows) { item in
                        if let day = item.day {
                            Text(day).font(.footnote).foregroundStyle(Theme.ink3)
                        }
                        MessageRow(item: item, myId: account.personId, speaker: speaker, session: session)
                            .id(item.id)
                    }
                }
                .padding(.horizontal, 18).padding(.vertical, 12)
            }
            .modifier(FollowTheEnd(sent: lastSent))
            .scrollDismissesKeyboard(.interactively)
        }
        .overlay {
            if let chat, chat.rows.isEmpty {
                if chat.fresh {
                    Text("Say something to start.").foregroundStyle(Theme.ink3)
                } else {
                    ProgressView()
                }
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            MessageBox(session: session, row: row, writing: writing)
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            VStack(spacing: 6) {
                if let ask = asks.first {
                    AskPanel(ask: ask) {
                        notDone = nil
                        reviewing = ask
                    } deny: { deny(ask) }
                }
                // the server's own words, also when the question itself has gone
                if let notDone {
                    Text(notDone).font(.footnote).foregroundStyle(Theme.amber).multilineTextAlignment(.center).padding(.horizontal, 20)
                }
            }
        }
        .sheet(item: $reviewing) { ask in
            AskSheet(asker: asker, ask: ask, card: ask.card { model.names[$0] }) { notDone = await answer(ask, allow: $0) }
        }
        .background(Theme.floor)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) { ChatName(row: row, writing: writing) }
        }
        .task(id: row.threadId) {
            for await next in await session.chat(row.threadId) { chat = next }
        }
        .task(id: row.threadId) {
            // a question can be raised or answered elsewhere without a word in the chat
            while !Task.isCancelled {
                await readAsks()
                try? await Task.sleep(for: .seconds(8))
            }
        }
        .task(id: chat?.rows.count) { await readAsks() }
        .task(id: newestSaved?.messageId) {
            // not marked read: it stays unread and is tried again with the next message
            if let message = newestSaved { try? await session.seen(message) }
        }
        .onDisappear { speaker.stop() }
    }

    private var asker: String {
        let names = row.agents.compactMap { model.names[$0] }
        return names.count == 1 ? "\(names[0]) asks" : "Needs your yes"
    }

    private func readAsks() async {
        struct Page: Encodable, Sendable { var limit = 50 }
        // without a line the panel stays as it was and is read again shortly
        guard let found: JSON = try? await session.call("tasks.needs_you", Page()) else { return }
        asks = Ask.waiting(found, in: row.threadId)
    }

    private func answer(_ ask: Ask, allow: Bool) async -> String? {
        struct Act: Encodable, Sendable {
            var taskId: String
            var action: String
            var note: String?
            var digest: String?
        }
        do {
            let _: JSON = try await session.call(
                "tasks.act",
                Act(
                    taskId: ask.id, action: allow ? "approve" : "reject", note: allow ? nil : "Not allowed.",
                    digest: ask.digest))
            await readAsks()
            return nil
        } catch {
            await readAsks()
            return AppModel.words(error)
        }
    }

    private func deny(_ ask: Ask) {
        Task { notDone = await answer(ask, allow: false) }
    }

    private var newestSaved: Message? {
        for item in (chat?.rows ?? []).reversed() {
            if case .saved(let message) = item { return message }
        }
        return nil
    }

    /// The newest message of the person that is still on its way.
    private var lastSent: String? {
        for item in (chat?.rows ?? []).reversed() {
            if case .unsent(let mine) = item { return mine.id }
        }
        return nil
    }

    /// The agent that is writing now, for the bubble at the top.
    private var writing: String? {
        for item in (chat?.rows ?? []).reversed() {
            if case .writing(let turn) = item, !turn.ended { return turn.agentId }
        }
        return nil
    }

    private var rows: [ChatItem] { ChatItem.list(chat) }

    private func older(_ scroll: ScrollViewProxy) {
        guard let first = chat?.rows.first?.id else { return }
        Task {
            // without a line nothing older can be read; scrolling up again asks again
            try? await session.older(row.threadId)
            scroll.scrollTo(first, anchor: .top)
        }
    }
}

/// One row, with what depends on its neighbours worked out once.
struct ChatItem: Identifiable {
    let row: Chat.Row
    /// Set on the first message of a day.
    let day: String?
    /// The newest answer of an agent has its buttons in view; older ones on a long press.
    let newestAnswer: Bool
    /// The words this one answers.
    let quoted: String?
    var id: String { row.id }

    static func list(_ chat: Chat?) -> [ChatItem] {
        guard let chat else { return [] }
        var bodies: [String: String] = [:]
        var newest: String?
        for case .saved(let message) in chat.rows {
            bodies[message.messageId] = message.body
            if message.author.kind == "agent" { newest = message.messageId }
        }
        var lastDay = ""
        return chat.rows.map { row in
            guard case .saved(let message) = row else {
                return ChatItem(row: row, day: nil, newestAnswer: false, quoted: nil)
            }
            let day = When.day(When.date(message.createdAt))
            defer { lastDay = day }
            return ChatItem(
                row: row, day: day == lastDay ? nil : day, newestAnswer: message.messageId == newest,
                quoted: message.replyTo.flatMap { bodies[$0] })
        }
    }
}

/// The name of the chat in its glass bubble. While somebody writes, their face is in it.
private struct ChatName: View {
    let row: ChatRow
    let writing: String?

    var body: some View {
        HStack(spacing: 8) {
            if let writing { AgentFace(id: writing, size: 26, state: .working) }
            Text(row.title).font(.callout.weight(.semibold)).lineLimit(1)
        }
        .padding(.horizontal, writing == nil ? 18 : 12)
        .frame(height: 40)
        .background(.regularMaterial, in: Capsule())
        .foregroundStyle(Theme.ink)
        .animation(.spring(duration: 0.3), value: writing)
        .accessibilityElement(children: .combine)
    }
}
