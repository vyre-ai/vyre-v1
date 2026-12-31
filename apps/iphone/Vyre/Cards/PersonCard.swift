import SwiftUI
import VyreKit

/// A person: whether they are around, a chat with them, and their agents.
struct PersonCard: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let id: String
    @State private var person: Answer
    @State private var around: Answer

    init(id: String) {
        self.id = id
        _person = State(initialValue: Answer("access.principals.get", ["principal": ["kind": "person", "id": .string(id)]]))
        _around = State(initialValue: Answer("devices.presence", ["people": [.string(id)]]))
    }

    var body: some View {
        let one = person.json["principal"]
        let presence = around.json["people"].list.first
        let agents = here.agents.json["agents"].list.filter { $0["ownerId"].text == id && $0["kind"].text != "teammate" }
        let shared = model.rows.filter { ($0.people ?? []).contains(id) }
        ScrollView {
            VStack(spacing: 0) {
                PersonMark(id: id, name: name, size: 84).padding(.top, 28)
                Text(verbatim: name).font(.title.bold()).padding(.top, 10).accessibilityAddTraits(.isHeader)
                Text(verbatim: [one["title"].text, Presence.words(presence)].filter { !$0.isEmpty }.joined(separator: ", "))
                    .font(.subheadline).foregroundStyle(Theme.ink3)
                if id != here.account.personId {
                    Button("Message") { here.write(to: id, model.all) }.buttonStyle(Wide())
                        .padding(.horizontal, 16).padding(.top, 18)
                }
                if !agents.isEmpty {
                    Heading("Agents")
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), alignment: .top), count: 3), spacing: 10) {
                        ForEach(agents, id: \.["agentId"].text) { agent in
                            let id = agent["agentId"].text
                            Mate(id: id, size: 52, state: model.state(id, here), words: agent["role"].text)
                        }
                    }
                    .padding(.horizontal, 10)
                }
                if !shared.isEmpty {
                    Heading("Chats together")
                    Rows(items: Array(shared.prefix(8))) { ChatLine(row: $0) }
                }
            }
            .foregroundStyle(Theme.ink)
            .padding(.bottom, 24)
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .presentationBackground(Theme.card)
        .follows(here.session, person, around)
    }

    private var name: String {
        let known = person.json["principal"]["name"].text
        return known.isEmpty ? model.name(Party(kind: "person", id: id)) : known
    }
}
