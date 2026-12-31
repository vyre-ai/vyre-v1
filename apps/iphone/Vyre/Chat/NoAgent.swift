import SwiftUI
import VyreKit

/// Who reads what is written in a chat, in words for the box and for the line under a message.
enum Readers {
    /// "Maya Lind" is "Maya".
    static func first(_ name: String) -> String { name.split(separator: " ").first.map(String.init) ?? name }

    @MainActor static func prompt(_ row: ChatRow, _ model: AppModel) -> String {
        let others = row.others(model.me)
        if row.agents.isEmpty {
            if let person = row.person(model.me) { return model.names[person].map { "Message \(first($0))" } ?? "Message" }
            return row.kind == "channel" || others.count > 1 ? "Message everyone here" : "Message"
        }
        guard row.agents.count == 1, others.isEmpty else { return "Message the team" }
        return "Message \(model.name(Party(kind: "agent", id: row.agents[0])))"
    }

    /// Nil where an agent reads along, and in a channel, where an agent is called by name.
    @MainActor static func line(_ row: ChatRow, _ model: AppModel) -> String? {
        guard row.kind == "chat", row.agents.isEmpty else { return nil }
        let others = row.others(model.me)
        let who = row.person(model.me).map { first(model.name(Party(kind: "person", id: $0))) } ?? (others.isEmpty ? "Only you" : "Everyone here")
        return "\(who) will see this. No agent is in this chat."
    }
}

/// Under a message that no agent reads.
struct NoAgent: View {
    let words: String
    let add: () -> Void

    var body: some View {
        VStack(alignment: .trailing, spacing: 0) {
            Text(words).font(.footnote).foregroundStyle(Theme.ink3).multilineTextAlignment(.trailing)
            Button("Add an agent", action: add).buttonStyle(Quiet()).font(.footnote.weight(.semibold))
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .padding(.leading, 60).padding(.top, -12)
    }
}

/// Picks the agent that comes into a chat.
struct AddAgent: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    @Environment(\.dismiss) private var dismiss
    let row: ChatRow
    @State private var adding = false
    @State private var trouble: String?

    var body: some View {
        let mates = here.mates.filter { !row.agents.contains($0["agentId"].text) }
        NavigationStack {
            InsidePage(title: "Add an agent") {
                if let trouble { Text(trouble).font(.footnote).foregroundStyle(Theme.amber).padding(.horizontal, 22) }
                if mates.isEmpty { Calm(answer: here.agents, empty: "You have no agent yet. The plus makes one.") }
                ForEach(mates, id: \.["agentId"].text) { one in
                    if one != mates.first { Hair() }
                    Button { add(one) } label: {
                        Line(title: one["name"].text, note: one["role"].text) { AgentFace(id: one["agentId"].text, size: 42) }
                    }
                    .buttonStyle(RowPress()).disabled(adding)
                }
            }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("Close", systemImage: "xmark") { dismiss() }.labelStyle(.iconOnly) }
            }
        }
        .presentationDetents([.medium, .large]).presentationDragIndicator(.visible).presentationBackground(Theme.card)
    }

    private func add(_ one: JSON) {
        adding = true
        Task {
            defer { adding = false }
            do {
                try await here.session.ask("threads.add_agent", ["threadId": .string(row.threadId), "agentId": one["agentId"]])
                await here.session.lookAgain("threads.get")
                // the server asks an agent only for what is written after it came
                here.toast = Toast(words: "\(one["name"].text) reads what you write from now on")
                dismiss()
            } catch { trouble = AppModel.words(error) }
        }
    }
}
