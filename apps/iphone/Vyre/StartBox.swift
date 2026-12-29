import SwiftUI
import VyreKit

/// The person's own assistant, where words typed on the first screen go.
struct Assistant {
    let agentId: String
    let name: String

    struct Opening: Encodable, Sendable {
        var kind = "chat"
        var agentIds: [String]
        var idempotencyKey: String
    }

    /// What `threads.start` is asked: a new chat each time. The same key again gives the same chat, so a second try makes no second one.
    func opening(key: String) -> Opening { Opening(agentIds: [agentId], idempotencyKey: key) }

    /// From `agents.list`; an old server says which one in the role line.
    static func of(_ found: JSON) -> Assistant? {
        let row = found["agents"].list.first { agent in
            let kind = agent["kind"].text
            return kind.isEmpty ? agent["role"].text == "assistant" : kind == "assistant"
        }
        guard let row, !row["agentId"].text.isEmpty else { return nil }
        return Assistant(agentId: row["agentId"].text, name: row["name"].text)
    }
}

/// The box under the chat list: what is sent here starts a new chat with the assistant.
struct StartBox: View {
    @Environment(AppModel.self) private var model
    let session: Session
    let open: (String) -> Void
    @State private var sending = false
    @State private var problem: String?
    /// Names the chat being started; it changes once the words are in it.
    @State private var key = UUID().uuidString

    var body: some View {
        // no chat has an empty id, so the words wait under it while another chat is open
        let text = Binding(get: { model.drafts[""] ?? "" }, set: { model.drafts[""] = $0 })
        VStack(spacing: 6) {
            if let problem {
                Label(problem, systemImage: "exclamationmark.circle").font(.footnote).foregroundStyle(Theme.amber)
            }
            HStack(alignment: .bottom, spacing: 5) {
                TextField("Ask or start anything", text: text, axis: .vertical)
                    .lineLimit(1...6)
                    .padding(.vertical, 11).padding(.leading, 16)
                    .padding(.trailing, Self.trimmed(text.wrappedValue).isEmpty ? 16 : 0)
                if !Self.trimmed(text.wrappedValue).isEmpty {
                    SendButton(sending: sending) { send(text.wrappedValue) }
                }
            }
            .frame(minHeight: 44)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 22))
            .shadow(color: .black.opacity(0.1), radius: 12, y: 6)
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
    }

    private static func trimmed(_ words: String) -> String { words.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// The words stay in the box until they are safe on the phone.
    private func send(_ words: String) {
        struct List: Encodable, Sendable { var section = "personal"; var limit = 100 }
        sending = true
        problem = nil
        Task {
            defer { sending = false }
            do {
                let found: JSON = try await session.call("agents.list", List())
                guard let assistant = Assistant.of(found) else {
                    problem = "There is no Assistant in this Space yet."
                    return
                }
                let made: JSON = try await session.call("threads.start", assistant.opening(key: key))
                let threadId = made["thread"]["threadId"].text
                guard !threadId.isEmpty else {
                    problem = "Could not open the chat. Try again."
                    return
                }
                try await session.send(Self.trimmed(words), to: threadId, agentNames: [assistant.name])
                key = UUID().uuidString
                if model.drafts[""] == words { model.drafts[""] = "" }
                open(threadId)
            } catch {
                problem = "Could not open the chat. Try again."
            }
        }
    }
}
