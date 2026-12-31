import SwiftUI
import VyreKit

/// Everything about one agent, half over any page: what it does now, and what it has.
struct AgentCard: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let id: String
    @State private var facts: Answer
    @State private var skills: Answer
    @State private var lines: Answer
    @State private var runs: Answer?
    @State private var inside: [Inside] = []

    enum Inside: Hashable { case chats, knows, uses }

    init(id: String) {
        self.id = id
        _facts = State(initialValue: Answer("memory.facts.list", ["agentId": .string(id), "status": ["current"], "limit": 100]))
        _skills = State(initialValue: Answer("skills.list", ["agentId": .string(id)]))
        _lines = State(initialValue: Answer("gate.agent_lines.get", ["agentId": .string(id)]))
    }

    var body: some View {
        let agent = here.agent(id)
        let chats = model.rows.filter { $0.agents.contains(id) }
        let name = model.name(Party(kind: "agent", id: id))
        NavigationStack(path: $inside) {
            ScrollView {
                VStack(spacing: 0) {
                    AgentFace(id: id, size: 84, state: model.state(id, here)).padding(.top, 28)
                    Text(verbatim: name).font(.title.bold()).padding(.top, 10).accessibilityAddTraits(.isHeader)
                    if let role = agent?["role"].text, !role.isEmpty {
                        Text(verbatim: role).font(.subheadline).foregroundStyle(Theme.ink3).multilineTextAlignment(.center).padding(.horizontal, 30)
                    }
                    HStack(spacing: 10) {
                        if let last = chats.first(where: { $0.agents.count == 1 }) ?? chats.first {
                            Button("Last chat") { here.go(.chat(last.threadId)) }.buttonStyle(Wide(go: false))
                        }
                        Button("New chat") { here.new(NewStart(agentId: id)) }.buttonStyle(Wide())
                    }
                    .padding(.horizontal, 16).padding(.top, 18).padding(.bottom, 14)
                    RowBox(raised: false) {
                        ForEach(jobs, id: \.["threadId"].text) { job in
                            Button { here.go(.chat(job["threadId"].text)) } label: {
                                BoxRow(symbol: "bubble.left", name: job.workWords, under: "Now")
                            }
                            .buttonStyle(RowPress())
                            BoxHair()
                        }
                        if let machine {
                            Button { here.go(.computer(machine["machineId"].text)) } label: {
                                BoxRow(symbol: "desktopcomputer", name: "Runs on", value: machine.machineName)
                            }
                            .buttonStyle(RowPress())
                            BoxHair()
                        }
                        row("clock.arrow.circlepath", "Chats", "\(chats.count)", .chats)
                        BoxHair()
                        row("doc.text", "Knows", facts.known ? "\(facts.json["total"].number.map { Int($0) } ?? facts.json["facts"].list.count)" : "", .knows)
                        BoxHair()
                        row("powerplug", "May use", uses, .uses)
                    }
                }
                .foregroundStyle(Theme.ink)
                .padding(.bottom, 24)
            }
            .background(Theme.card)
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(for: Inside.self) { what in
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        switch what {
                        case .chats: AgentChats(rows: chats)
                        case .knows: AgentKnows(facts: facts)
                        case .uses: AgentUses(agent: agent, skills: ownSkills, lines: lines)
                        }
                    }
                    .padding(.vertical, 8)
                }
                .background(Theme.card)
                .navigationTitle(what == .chats ? "Chats" : what == .knows ? "Knows" : "May use")
                .navigationBarTitleDisplayMode(.inline)
            }
        }
        .presentationDetents([.fraction(0.72), .large])
        .presentationDragIndicator(.visible)
        .presentationBackground(Theme.card)
        .follows(here.session, facts, skills, lines)
        .task(id: here.job(of: id)?["threadId"].text ?? chats.first?.threadId) {
            guard let chat = here.job(of: id)?["threadId"].text ?? chats.first(where: { $0.kind == "chat" })?.threadId else { return }
            let next = Answer("engine.placement.options", ["threadId": .string(chat), "agentId": .string(id)])
            runs = next
            await next.follow(here.session)
        }
    }

    private var jobs: [JSON] { here.working.json["working"].list.filter { $0["agentId"].text == id } }

    /// The computer its newest chat runs on, as the list of computers names it.
    private var machine: JSON? {
        guard let runs, let id = Moving(runs.json)?.next else { return nil }
        return here.machines.json["machines"].list.first { $0["machineId"].text == id }
    }

    /// The ones every agent has say nothing about this one.
    private var ownSkills: [JSON] { skills.json["skills"].list.filter { $0["tier"].text != "builtin" && $0["enabled"].isTrue } }

    private var uses: String {
        guard skills.known else { return "" }
        return ownSkills.isEmpty ? "" : ownSkills.count == 1 ? "1 skill" : "\(ownSkills.count) skills"
    }

    private func row(_ symbol: String, _ name: String, _ value: String, _ to: Inside) -> some View {
        Button { inside.append(to) } label: { BoxRow(symbol: symbol, name: name, value: value) }.buttonStyle(RowPress())
    }
}

private struct AgentChats: View {
    let rows: [ChatRow]

    var body: some View {
        if rows.isEmpty {
            Text("No chats with you yet.").font(.subheadline).foregroundStyle(Theme.ink3).padding(22)
        }
        Rows(items: rows) { ChatLine(row: $0) }
    }
}

/// What it remembers, in its own words.
private struct AgentKnows: View {
    let facts: Answer

    var body: some View {
        let all = facts.json["facts"].list
        if all.isEmpty { Calm(answer: facts, empty: "Nothing kept yet. It keeps what matters from your chats.") }
        ForEach(all, id: \.["factId"].text) { fact in
            if fact != all.first { Divider().padding(.leading, 22) }
            VStack(alignment: .leading, spacing: 3) {
                Text(verbatim: fact["text"].text)
                if let at = fact["learnedAt"].number { Text(When.short(When.date(at))).font(.footnote).foregroundStyle(Theme.ink3) }
            }
            .padding(.horizontal, 22).padding(.vertical, 11)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .foregroundStyle(Theme.ink)
    }
}

/// Its skills, the Vault items it may fill in by name, and what it asks about first.
private struct AgentUses: View {
    let agent: JSON?
    let skills: [JSON]
    let lines: Answer

    var body: some View {
        let keys = agent?["vaultKeys"].list.map(\.text) ?? []
        let asks = lines.json["lines"].list.filter { $0["asks"].isTrue }
        let alone = lines.json["lines"].list.filter { !$0["asks"].isTrue }
        Group {
            if !skills.isEmpty {
                Heading("Skills")
                ForEach(skills, id: \.["name"].text) { words($0["name"].text, $0["description"].text) }
            }
            if !keys.isEmpty {
                Heading("From the Vault")
                ForEach(keys, id: \.self) { words($0, "") }
            }
            if !asks.isEmpty {
                Heading("Asks first")
                ForEach(asks, id: \.["act"].text) { words($0["title"].text, $0["locked"].text) }
            }
            if !alone.isEmpty {
                Heading("Does alone")
                ForEach(alone, id: \.["act"].text) { words($0["title"].text, "") }
            }
            if !lines.known { Calm(answer: lines, empty: "") }
        }
    }

    private func words(_ name: String, _ note: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: name).foregroundStyle(Theme.ink)
            if !note.isEmpty { Text(verbatim: note).font(.subheadline).foregroundStyle(Theme.ink3) }
        }
        .padding(.horizontal, 22).padding(.vertical, 7)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
