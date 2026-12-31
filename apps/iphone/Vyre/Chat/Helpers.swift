import SwiftUI
import VyreKit

/// The helpers an agent has at work for this chat. A press goes to what one of them does.
struct Helpers: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    @State private var helpers: Answer

    init(threadId: String) {
        _helpers = State(initialValue: Answer("chat.helpers.list", ["threadId": .string(threadId)]))
    }

    var body: some View {
        let busy = helpers.json["helpers"].list.filter { $0["status"].text == "running" }
        VStack(spacing: 10) {
            ForEach(busy, id: \.["threadId"].text) { one in
                let id = one["agentId"].text
                Button { here.go(.chat(one["threadId"].text)) } label: {
                    HStack(spacing: 14) {
                        AgentFace(id: id, size: 34, state: .working)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(verbatim: one["title"].text).font(.subheadline.weight(.semibold)).lineLimit(2)
                            Text(verbatim: "\(model.name(Party(kind: "agent", id: id))) works on this").font(.footnote).foregroundStyle(Theme.ink3)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        Arrow()
                    }
                    .foregroundStyle(Theme.ink)
                    .padding(.horizontal, 16).padding(.vertical, 12)
                    .card(20)
                    .contentShape(Rectangle())
                }
                .buttonStyle(Shrink())
                .accessibilityElement(children: .combine)
            }
        }
        .follows(here.session, helpers, every: 8)
    }
}
