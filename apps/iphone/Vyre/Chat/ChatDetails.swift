import SwiftUI
import VyreKit

/// What there is to know about a chat: who is in it, the model, its files, where it runs, and how much it does alone.
struct ChatDetails: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let id: String
    @State private var thread: Answer
    @State private var models: Answer?
    @State private var runs: Answer
    @State private var inside: [Inside] = []

    enum Inside: Hashable { case model(String), files, search, alone, runs, people }

    init(id: String) {
        self.id = id
        _thread = State(initialValue: Answer("threads.get", ["threadId": .string(id)]))
        _runs = State(initialValue: Answer("engine.placement.options", ["threadId": .string(id)]))
    }

    var body: some View {
        let facts = thread.json["thread"]
        let title = (model.row(id) ?? ChatRow(thread: facts)).flatMap(model.title) ?? " "
        let people = facts["members"].list.filter { $0["kind"].text == "person" && $0["id"].text != here.account.personId }
        NavigationStack(path: $inside) {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    VStack(spacing: 2) {
                        if thread.known { ChatName(id: id, title: title) } else { Text(verbatim: title).font(.title3.bold()) }
                        if let under = under(people) { Text(under).font(.subheadline).foregroundStyle(Theme.ink3).multilineTextAlignment(.center) }
                    }
                    .frame(maxWidth: .infinity).padding(.horizontal, 30).padding(.top, 26)
                    if !facts["agents"].isEmpty || !people.isEmpty {
                        RowBox(raised: false) {
                            ForEach(facts["agents"].list, id: \.["agentId"].text) { one in
                                if one != facts["agents"].list.first { Hair() }
                                agent(one, alone: facts["agents"].list.count == 1)
                            }
                            ForEach(people, id: \.["id"].text) { one in
                                if !facts["agents"].isEmpty || one != people.first { Hair() }
                                let name = model.name(Party(kind: "person", id: one["id"].text))
                                Button { here.show(.person(one["id"].text)) } label: {
                                    Line(title: name, note: "Reads and writes here") { PersonMark(id: one["id"].text, name: name) }
                                }
                                .buttonStyle(RowPress())
                            }
                        }
                    } else if !thread.known {
                        Calm(answer: thread, empty: "")
                    }
                    RowBox(raised: false) {
                        if let lead {
                            row("sparkle", "Model", modelName, .model(lead))
                            BoxHair()
                        }
                        row("doc", "Files", "", .files)
                        BoxHair()
                        row("magnifyingglass", "Search in this chat", "", .search)
                        if lead != nil, thread.known {
                            BoxHair()
                            row("hand.raised", "What it does alone", AlonePage.name(facts["mode"].text), .alone)
                        }
                        if let machine {
                            BoxHair()
                            row("desktopcomputer", "Runs on", machine.machineName, .runs)
                        }
                        if mayAdd(facts) {
                            BoxHair()
                            row("person.badge.plus", "Add a person", "", .people)
                        }
                    }
                }
                .foregroundStyle(Theme.ink).padding(.bottom, 24)
            }
            .background(Theme.card)
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(for: Inside.self) { what in
                switch what {
                case .model(let agent): ChatModelPage(threadId: id, agentId: agent)
                case .files: ChatFiles(threadId: id)
                case .search: ChatSearch(threadId: id)
                case .alone: AlonePage(threadId: id, thread: thread)
                case .runs: ChatRunsOn(threadId: id, agentId: lead ?? "", title: title, runs: runs)
                case .people: AddPerson(threadId: id, has: people.map { $0["id"].text })
                }
            }
        }
        .presentationDetents([.medium, .large]).presentationDragIndicator(.visible).presentationBackground(Theme.card)
        .follows(here.session, thread, runs)
        .task(id: lead) {
            guard let lead else { return }
            let next = Answer("engine.models.list", ["threadId": .string(id), "agentId": .string(lead)])
            models = next
            await next.follow(here.session)
        }
    }

    /// The agent that answers when nobody is called by name.
    private var lead: String? {
        let agents = thread.json["thread"]["agents"].list
        return (agents.first { $0["mode"].text == "lead" } ?? agents.first)?["agentId"].text.nonEmpty
    }

    private var modelName: String { models.map { ChatModelPage.picked($0.json)?["title"].text ?? "" } ?? "" }

    private var machine: JSON? {
        guard let id = Moving(runs.json)?.next else { return nil }
        return here.machines.json["machines"].list.first { $0["machineId"].text == id }
    }

    /// Whoever comes in reads the chat, so only a person who is in it brings somebody.
    private func mayAdd(_ thread: JSON) -> Bool { thread["kind"].text == "chat" && thread["projectId"].isEmpty }

    private func under(_ people: [JSON]) -> String? {
        guard thread.known else { return nil }
        switch people.count {
        case 0: return "Only you and the agents here"
        case 1: return "You and \(model.name(Party(kind: "person", id: people[0]["id"].text)))"
        default: return "You and \(people.count) others"
        }
    }

    private func agent(_ one: JSON, alone: Bool) -> some View {
        let agent = one["agentId"].text
        let busy = here.job(of: agent)?["threadId"].text == id
        let role = here.agent(agent)?["role"].text ?? ""
        let words = busy ? "Works on this now" : one["mode"].text == "lead" && !alone ? "Leads this chat" : role.nonEmpty ?? "Answers here"
        return Button { here.show(.agent(agent)) } label: {
            Line(title: model.name(Party(kind: "agent", id: agent)), note: words) { AgentFace(id: agent, size: 38, state: busy ? .working : .idle) }
        }
        .buttonStyle(RowPress())
        .accessibilityHint("Opens the card")
    }

    private func row(_ symbol: String, _ name: String, _ value: String, _ to: Inside) -> some View {
        Button { inside.append(to) } label: { BoxRow(symbol: symbol, name: name, value: value) }.buttonStyle(RowPress())
    }
}

/// The chat's name, changed right where it stands.
private struct ChatName: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let id: String
    let title: String
    @State private var typed: String?
    @FocusState private var writing: Bool

    var body: some View {
        HStack(spacing: 6) {
            TextField("Name this chat", text: Binding(get: { typed ?? title }, set: { typed = $0.replacingOccurrences(of: "\n", with: "") }))
                .font(.title3.bold()).multilineTextAlignment(.center).focused($writing).submitLabel(.done)
                .onSubmit(keep).fixedSize(horizontal: (typed ?? title).count < 24, vertical: true)
                .accessibilityLabel("Chat name")
            Button { writing = true } label: {
                Image(systemName: "pencil").font(.footnote.weight(.bold)).foregroundStyle(Theme.ink3)
                    .frame(width: 32, height: 44).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Rename")
        }
        .frame(minHeight: 44)
        .onChange(of: writing) { _, writing in
            if !writing { keep() }
        }
    }

    private func keep() {
        guard let typed else { return }
        let name = typed.trimmed
        guard !name.isEmpty, name != title else { return self.typed = nil }
        Task {
            do {
                try await here.session.ask("threads.update", ["threadId": .string(id), "title": .string(name)])
                await here.session.lookAgain("threads.get")
                self.typed = nil
            } catch {
                // the typed name stays, to be sent again
                model.said = AppModel.words(error)
            }
        }
    }
}
