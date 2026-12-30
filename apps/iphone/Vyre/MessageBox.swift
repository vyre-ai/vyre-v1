import SwiftUI
import VyreKit

struct MessageBox: View {
    @Environment(AppModel.self) private var model
    let session: Session
    let row: ChatRow
    /// The agent whose answer is being written now; while there is one and the box is empty, Send is Stop.
    let writing: String?
    @State private var notStopped = false
    @State private var notKept = false
    @State private var sending = false
    @FocusState private var typing: Bool

    var body: some View {
        let text = Binding(get: { model.drafts[row.threadId] ?? "" }, set: { model.drafts[row.threadId] = $0 })
        let empty = text.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        VStack(spacing: 6) {
            LineNote(line: model.line)
            if notKept {
                Label("Your message could not be saved. It is still here.", systemImage: "exclamationmark.circle")
                    .font(.footnote).foregroundStyle(Theme.amber)
            }
            if notStopped, writing != nil {
                Text("That did not stop. Try again.").font(.footnote).foregroundStyle(Theme.amber)
            }
            if let reply = model.replies[row.threadId] {
                ReplyBar(reply: reply) { model.replies[row.threadId] = nil }
            }
            HStack(alignment: .bottom, spacing: 5) {
                TextField("Message the team", text: text, axis: .vertical)
                    .lineLimit(1...6)
                    .focused($typing)
                    .padding(.vertical, 11).padding(.leading, 16).padding(.trailing, empty && writing == nil ? 16 : 0)
                if empty, let writing {
                    Button { stop(writing) } label: {
                        Image(systemName: "stop.fill").font(.footnote)
                            .foregroundStyle(Theme.actInk)
                            .frame(width: 34, height: 34)
                            .background(Theme.act, in: Circle())
                    }
                    .padding(5)
                    .accessibilityLabel("Stop")
                } else if !empty {
                    SendButton(sending: sending) { send(text.wrappedValue) }
                }
            }
            .frame(minHeight: 44)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 22))
            .shadow(color: .black.opacity(0.1), radius: 12, y: 6)
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .onChange(of: model.replies[row.threadId]) { _, reply in
            if reply != nil { typing = true }
        }
        // or the keyboard stays up over the chat list
        .onDisappear { typing = false }
    }

    private func stop(_ agentId: String) {
        struct Stop: Encodable, Sendable { var threadId: String; var agentId: String }
        Task {
            do {
                let _: JSON = try await session.call("engine.stop", Stop(threadId: row.threadId, agentId: agentId))
                notStopped = false
            } catch {
                notStopped = true
            }
        }
    }

    /// The words stay in the box until they are safe on the phone.
    private func send(_ words: String) {
        sending = true
        let reply = model.replies[row.threadId]
        let names = row.agents.compactMap { model.names[$0] }
        Task {
            defer { sending = false }
            do {
                try await session.send(
                    words.trimmingCharacters(in: .whitespacesAndNewlines), to: row.threadId, replyTo: reply?.id,
                    agentNames: names)
                if model.replies[row.threadId] == reply { model.replies[row.threadId] = nil }
                if model.drafts[row.threadId] == words { model.drafts[row.threadId] = "" }
                notKept = false
            } catch {
                notKept = true
            }
        }
    }
}

struct SendButton: View {
    let sending: Bool
    let press: () -> Void

    var body: some View {
        Button(action: press) {
            Image(systemName: "arrow.up").font(.body.weight(.semibold))
                .foregroundStyle(Theme.actInk)
                .frame(width: 34, height: 34)
                .background(Theme.act, in: Circle())
        }
        .padding(5)
        .disabled(sending)
        .accessibilityLabel("Send")
    }
}
