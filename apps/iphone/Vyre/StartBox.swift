import SwiftUI
import VyreKit

/// The person's own assistant, where words typed on the first screen go.
struct Assistant {
    let agentId: String
    let name: String

    struct Main: Encodable, Sendable { var agentId: String; var idempotencyKey: String }

    /// The one chat the person has with their assistant, made the first time it is asked for. nil when the answer names none.
    func mainChat(_ ask: @Sendable (String, Main) async throws -> JSON) async throws -> String? {
        let found = try await ask("threads.main", Main(agentId: agentId, idempotencyKey: UUID().uuidString))
        let threadId = found["thread"]["threadId"].text
        return threadId.isEmpty ? nil : threadId
    }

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

/// The box under the chat list: what is sent here goes into the person's one chat with the assistant.
struct StartBox: View {
    @Environment(AppModel.self) private var model
    let session: Session
    let open: (String) -> Void
    @State private var sending = false
    @State private var problem: String?
    @FocusState private var typing: Bool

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
                    .focused($typing)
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
                let session = session
                guard let threadId = try await assistant.mainChat({ try await session.call($0, $1) }) else {
                    problem = "Could not open the chat. Try again."
                    return
                }
                try await session.send(Self.trimmed(words), to: threadId, agentNames: [assistant.name])
                if model.drafts[""] == words { model.drafts[""] = "" }
                typing = false
                open(threadId)
            } catch {
                problem = "Could not open the chat. Try again."
            }
        }
    }
}
