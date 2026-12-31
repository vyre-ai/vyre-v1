import SwiftUI
import VyreKit

/// What waits for the person, what goes on, and who works now.
struct HomePage: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    @State private var projects = Answer("projects.list", ["mine": true, "limit": 50])
    @State private var goals = Answer("goals.list", ["scope": "all", "open": true])

    var body: some View {
        MainPage {
            SpacesMark()
        } content: {
            NeedsYou()
            Heading("Projects")
            ProjectRows(projects: projects, goals: goals, most: 6)
            WorkingNow()
        }
        .follows(here.session, projects, goals)
    }
}

/// The oldest question as a card, and how many wait behind it.
private struct NeedsYou: View {
    @Environment(Here.self) private var here
    @State private var all = false

    var body: some View {
        let asks = here.asks
        if !asks.isEmpty {
            Heading("Needs you")
            VStack(spacing: 12) {
                ForEach(Array((all ? asks : Array(asks.prefix(1))).enumerated()), id: \.element["id"].text) { _, task in
                    NeedCard(task: task)
                }
                if asks.count > 1 {
                    Button(all ? "Show one" : asks.count == 2 ? "1 more waits" : "\(asks.count - 1) more wait") {
                        withAnimation(.snappy) { all.toggle() }
                    }
                    .font(.subheadline.weight(.medium)).buttonStyle(Quiet(wide: true))
                }
            }
            .padding(.horizontal, 14).padding(.top, 2)
        } else if !here.needs.known {
            Calm(answer: here.needs, empty: "").padding(.top, 8)
        }
    }
}

/// One question: who asks, since when, what it is, and the way to read all of it.
struct NeedCard: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let task: JSON

    var body: some View {
        let chat = model.row(task.askChat)
        let agent = chat?.agents.first
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 14) {
                if let agent { FaceButton(id: agent, size: 38, state: .needs) } else { Square(symbol: "checkmark.circle", size: 38) }
                VStack(alignment: .leading, spacing: 1) {
                    Text(agent.map { model.name(Party(kind: "agent", id: $0)) } ?? "Task").font(.callout.weight(.semibold))
                    if let title = chat.flatMap(model.title) { Text(verbatim: title).font(.footnote).foregroundStyle(Theme.ink3).lineLimit(1) }
                }
                Spacer(minLength: 4)
                if let since = task["createdAt"].number {
                    Text(When.since(since)).font(.footnote.weight(.semibold)).foregroundStyle(Theme.amber)
                        .accessibilityLabel("Waits since \(When.since(since))")
                }
            }
            // for a yes or no these are the cleaned words, the same as on the sheet
            Text(verbatim: ask?.title ?? task["title"].text).font(.title3.weight(.semibold)).padding(.top, 6).lineLimit(3)
            if !line.isEmpty { Text(verbatim: line).font(.subheadline).foregroundStyle(Theme.ink3).lineLimit(2) }
            Button(task["kind"].text == "approve" ? "Review" : "Open") { open() }.buttonStyle(Wide()).padding(.top, 10)
        }
        .foregroundStyle(Theme.ink)
        .padding(16)
        .card(28)
    }

    private var ask: Ask? { Ask(task) }

    private var line: String {
        if let ask { return ask.summary.isEmpty ? ask.why : ask.summary }
        let summary = task["summary"].text
        return summary == task["title"].text ? task["why"].text : summary
    }

    private func open() {
        if task["kind"].text == "approve" {
            here.show(.ask(task["id"].text))
        } else if !task.askChat.isEmpty {
            here.go(.chat(task.askChat))
        } else {
            here.show(.task(task["id"].text))
        }
    }
}

/// The agents that work now, and on how many computers.
private struct WorkingNow: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here

    var body: some View {
        let jobs = here.working.json["working"].list
        let busy = here.machines.json["machines"].list.filter { $0["runs"]["turns"].count > 0 }.count
        Heading(words: "Working now") {
            Button { here.go(.compute) } label: {
                HStack(spacing: 4) {
                    Text(busy == 0 ? "Computers" : busy == 1 ? "On 1 computer" : "On \(busy) computers")
                    Image(systemName: "chevron.right").font(.caption.weight(.semibold))
                }
                .font(.subheadline).foregroundStyle(Theme.ink3)
                .frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens the Compute Manager")
        }
        if jobs.isEmpty {
            Calm(answer: here.working, empty: "Nobody works now.")
        } else {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), alignment: .top), count: 3), spacing: 14) {
                ForEach(Array(jobs.enumerated()), id: \.offset) { _, job in
                    Mate(
                        id: job["agentId"].text, size: 46, state: .working,
                        words: job.workWords)
                }
            }
            .padding(.horizontal, 10)
        }
    }
}
