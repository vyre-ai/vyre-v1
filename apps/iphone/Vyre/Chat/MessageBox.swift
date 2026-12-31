import SwiftUI
import VyreKit

struct MessageBox: View {
    @Environment(AppModel.self) private var model
    let session: Session
    let row: ChatRow
    /// The agent whose answer is being written now; while there is one and the box is empty, Stop is there.
    let writing: String?
    /// Set in a chat that is only a page yet: the first message makes it.
    var opening: Opening?
    /// The question or plan the words typed here would answer.
    var answering: Waiting?
    let cards: Cards
    @State private var picked: [Picked] = []
    @State private var notStopped = false
    @State private var notKept = false
    @State private var sending = false
    /// Why other words for a message were not taken.
    @State private var trouble: String?
    @FocusState private var typing: Bool

    var body: some View {
        let text = Binding(get: { model.drafts[row.threadId] ?? "" }, set: { model.drafts[row.threadId] = $0 })
        VStack(spacing: 6) {
            if notKept {
                Label("Your message could not be saved. It is still here.", systemImage: "exclamationmark.circle")
                    .font(.footnote).foregroundStyle(Theme.amber)
            }
            if notStopped, writing != nil {
                Text("That did not stop. Try again.").font(.footnote).foregroundStyle(Theme.amber)
            }
            if let trouble, edit != nil {
                Text(trouble).font(.footnote).foregroundStyle(Theme.amber).multilineTextAlignment(.center)
            }
            if let edit {
                EditBar(message: edit.message) { model.leaveEdit(row.threadId) }
            } else if let reply = model.replies[row.threadId] {
                ReplyBar(reply: reply) { model.replies[row.threadId] = nil }
            }
            WordBox(
                prompt: asked.map { cards.changing != nil ? "What should be different?" : $0.hint ?? "" } ?? Readers.prompt(row, model), words: text, picked: $picked, sending: sending, stop: writing.map { id in { stop(id) } }, typing: $typing,
                send: {
                    if let edit {
                        change(edit.message, text.wrappedValue)
                    } else if let asked, let call = asked.typed(text.wrappedValue, picked: cards.picked[asked.id] ?? []) {
                        answer(asked, call, text.wrappedValue)
                    } else {
                        send(text.wrappedValue)
                    }
                }
            ) {
                // the files of a sent message stay as they are
                if edit == nil { AttachButton(picked: $picked) }
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .onChange(of: edit) { _, edit in
            trouble = nil
            if edit != nil { typing = true }
        }
        .onChange(of: cards.changing) { _, changing in
            if changing != nil { typing = true }
        }
        .onChange(of: model.replies[row.threadId]) { _, reply in
            if reply != nil { typing = true }
        }
    }

    private var edit: Editing? { model.edits[row.threadId] }

    /// A reply or a file is a message of its own, never an answer to the card.
    private var asked: Waiting? {
        edit == nil && picked.isEmpty && model.replies[row.threadId] == nil ? answering : nil
    }

    private func answer(_ waiting: Waiting, _ call: (call: String, input: JSON), _ words: String) {
        cards.send(waiting.id, call.call, call.input, session, model: model) {
            if model.drafts[row.threadId] == words { model.drafts[row.threadId] = "" }
            cards.changing = nil
        }
    }

    /// The old words stay in the chat, and the new ones in the box, until the server has them.
    private func change(_ message: Message, _ words: String) {
        guard words.trimmed != message.body.trimmed else { return model.leaveEdit(row.threadId) }
        sending = true
        let names = row.agents.compactMap { model.names[$0] }
        Task {
            defer { sending = false }
            do {
                try await session.edit(
                    message, to: words.trimmed, agentNames: names, files: message.files.map { Chosen(name: $0.title, mime: "", fileId: $0.id) })
                if edit?.message == message { model.leaveEdit(row.threadId) }
            } catch { trouble = AppModel.words(error) }
        }
    }

    private func stop(_ agentId: String) {
        Task {
            do {
                try await session.ask("engine.stop", ["threadId": .string(row.threadId), "agentId": .string(agentId)])
                notStopped = false
            } catch {
                notStopped = true
            }
        }
    }

    /// The words stay in the box until they are safe on the phone.
    private func send(_ words: String) {
        sending = true
        let (reply, files) = (model.replies[row.threadId], picked)
        let names = row.agents.compactMap { model.names[$0] }
        Task {
            defer { sending = false }
            do {
                if let opening {
                    _ = try await session.start(opening, saying: words.trimmed, files: files.map(\.chosen), at: row.threadId)
                } else {
                    try await session.send(
                        words.trimmed, to: row.threadId, replyTo: reply?.id, agentNames: names, files: files.map(\.chosen))
                }
                if model.replies[row.threadId] == reply { model.replies[row.threadId] = nil }
                if model.drafts[row.threadId] == words { model.drafts[row.threadId] = "" }
                picked.removeAll { one in files.contains { $0.id == one.id } }
                notKept = false
            } catch {
                notKept = true
            }
        }
    }
}
