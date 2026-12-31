import SwiftUI
import VyreKit

/// The name of the chat in its glass bubble, with who is at work in it. A press opens what there is to know about the chat.
struct ChatBubble: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    @Environment(\.grow) private var grow
    let row: ChatRow
    /// The answer that is being written now.
    let turn: Turn?
    /// The agents that wait for a person.
    let stuck: [String]

    var body: some View {
        let who = turn?.agentId ?? stuck.first
        Button { here.show(.chat(row.threadId)) } label: {
            HStack(spacing: 8) {
                if who != nil || row.agents.count > 1 {
                    HStack(spacing: -7) {
                        ForEach(faces(who), id: \.self) { AgentFace(id: $0, size: 26, state: stuck.contains($0) ? .needs : $0 == who ? .working : .idle) }
                    }
                    .accessibilityHidden(true)
                }
                if who == nil, let person = row.person(here.account.personId) {
                    PersonMark(id: person, name: model.name(Party(kind: "person", id: person)), size: 26)
                }
                VStack(alignment: .leading, spacing: 0) {
                    Text(verbatim: model.title(row) ?? " ").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink)
                    if let who {
                        let name = model.name(Party(kind: "agent", id: who))
                        let waits = stuck.contains(who)
                        Text(verbatim: waits ? "\(name) waits for you" : turn.map { Self.words($0, name) } ?? "").font(.caption).foregroundStyle(waits ? Theme.amber : Theme.ink3)
                    }
                }
                .lineLimit(1)
            }
            .padding(.horizontal, who == nil ? 18 : 14)
            .frame(minHeight: 44)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .glass(Capsule(), press: true)
        .grows("chat", grow)
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .animation(.spring(duration: 0.3), value: who)
        .accessibilityHint("Opens the details of this chat")
    }

    private func faces(_ who: String?) -> [String] {
        guard let who else { return Array(row.agents.prefix(3)) }
        return row.agents.contains(who) ? Array(([who] + row.agents.filter { $0 != who }).prefix(3)) : [who]
    }

    /// "<name> is reading files", from the server's word for the step.
    static func words(_ turn: Turn, _ name: String) -> String {
        guard turn.text.isEmpty || turn.steps.last?.running == true, let step = StepWords.now(turn.steps) else {
            return turn.text.isEmpty ? "\(name) is thinking" : "\(name) is writing"
        }
        return step.firstWord.hasSuffix("ing") ? "\(name) is \(step.lowercasedFirst)" : "\(name) is working"
    }
}

extension EnvironmentValues {
    /// Where a sheet grows out of what was pressed.
    @Entry var grow: Namespace.ID?
}

extension View {
    @ViewBuilder func grows(_ id: String, _ space: Namespace.ID?) -> some View {
        if let space { matchedTransitionSource(id: id, in: space) } else { self }
    }

    @ViewBuilder func grown(_ id: String, _ space: Namespace.ID?) -> some View {
        if let space { navigationTransition(.zoom(sourceID: id, in: space)) } else { self }
    }
}
