import SwiftUI
import VyreKit

struct ProjectsPage: View {
    @Environment(Here.self) private var here
    @State private var projects = Answer("projects.list", ["limit": 100])
    @State private var goals = Answer("goals.list", ["scope": "all", "open": true])

    var body: some View {
        PlainPage(title: "Projects") { ProjectRows(projects: projects, goals: goals) }
            .follows(here.session, projects, goals)
    }
}

/// One project: its goal, what waits, its chats, who is on it, and its folder.
struct ProjectPage: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let id: String
    @State private var overview: Answer
    @State private var goals: Answer

    init(id: String) {
        self.id = id
        _overview = State(initialValue: Answer("projects.overview", ["projectId": .string(id)]))
        _goals = State(initialValue: Answer("goals.list", ["scope": "project", "projectId": .string(id)]))
    }

    var body: some View {
        let project = overview.json["project"]
        let open = goals.json["goals"].list
        // goals run in chats of their own, and the project has one for everybody
        let chats = (open.map { $0["threadId"].text } + overview.json["recentThreads"].list.map { $0["threadId"].text }).filter { !$0.isEmpty }.unique
        let tasks = (overview.json["waiting"].list + overview.json["late"].list).filter { !$0["taskId"].text.isEmpty }
        PlainPage(title: project["title"].text.isEmpty ? "Project" : project["title"].text) {
            if overview.known {
                if !project["summary"].text.isEmpty {
                    Text(verbatim: project["summary"].text).foregroundStyle(Theme.ink3).padding(.horizontal, 22)
                }
                if let update = overview.json["statusUpdate"]["text"].text.nonEmpty {
                    Text(verbatim: update).foregroundStyle(Theme.ink).padding(.horizontal, 22).padding(.top, 10)
                }
                if !open.isEmpty {
                    Heading(open.count == 1 ? "Goal" : "Goals")
                    ForEach(open, id: \.["id"].text) { GoalRow(goal: $0) }
                }
                if !tasks.isEmpty {
                    Heading("Waiting")
                    ForEach(tasks, id: \.["taskId"].text) { task in
                        Button { here.show(.task(task["taskId"].text)) } label: {
                            Line(title: task["title"].text, note: task["due"].number.map { TaskWords.due($0) } ?? "") { Square(symbol: "checkmark.circle") }
                        }
                        .buttonStyle(RowPress())
                    }
                }
                if !chats.isEmpty {
                    Heading("Chats")
                    Rows(items: chats.map { id in
                        model.row(id) ?? ChatRow(
                            threadId: id, kind: "chat",
                            title: overview.json["recentThreads"].list.first { $0["threadId"].text == id }?["title"].text
                                ?? open.first { $0["threadId"].text == id }?["title"].text ?? "",
                            agents: open.first { $0["threadId"].text == id }.map { [$0["leadAgentId"].text] } ?? [], lastAt: 0)
                    }) { ChatLine(row: $0) }
                }
                Heading("On it")
                ScrollView(.horizontal) {
                    HStack(spacing: 12) {
                        ForEach(overview.json["people"].list.filter { $0["kind"].text != "group" }, id: \.["principal"].text) { one in Member(kind: one["kind"].text, id: one["principal"].text) }
                    }
                    .padding(.horizontal, 20)
                }
                .scrollIndicators(.hidden)
                if let folder = project["folderId"].text.nonEmpty {
                    Heading("Files")
                    Button { here.go(.folder(folder, project["title"].text)) } label: {
                        Line(title: project["title"].text, note: "Its folder") { Square(symbol: "folder") } end: { Arrow() }
                    }
                    .buttonStyle(RowPress())
                }
            } else {
                Calm(answer: overview, empty: "")
            }
        }
        .follows(here.session, overview, goals)
    }
}

private struct GoalRow: View {
    let goal: JSON

    var body: some View {
        let (done, total) = (goal["stops"]["done"].count, goal["stops"]["total"].count)
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(verbatim: goal["title"].text).font(.body.weight(.semibold))
                Spacer(minLength: 8)
                if let by = goal["deadline"].number, by > 0 { Text(TaskWords.due(by)).font(.footnote).foregroundStyle(Theme.ink3) }
            }
            if let words = goal["blocked"]["short"].text.nonEmpty ?? goal["now"].text.nonEmpty {
                Text(verbatim: words).font(.subheadline).foregroundStyle(goal["blocked"]["short"].text.isEmpty ? Theme.ink3 : Theme.amber)
            }
            if total > 0 {
                HStack(spacing: 10) {
                    ProgressView(value: Double(min(done, total)), total: Double(total)).tint(Theme.ink)
                    Text("\(done) of \(total)").font(.footnote.weight(.medium)).foregroundStyle(Theme.ink3)
                }
            }
        }
        .foregroundStyle(Theme.ink)
        .padding(16).card().padding(.horizontal, 16).padding(.vertical, 5)
        .accessibilityElement(children: .combine)
    }
}

/// Somebody on a project, who opens as a card.
private struct Member: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let kind: String
    let id: String

    var body: some View {
        let name = model.name(Party(kind: kind, id: id))
        Button { here.show(kind == "agent" ? .agent(id) : .person(id)) } label: {
            VStack(spacing: 6) {
                if kind == "agent" { AgentFace(id: id, size: 46) } else { PersonMark(id: id, name: name, size: 46) }
                Text(verbatim: name.firstWord).font(.footnote.weight(.medium)).foregroundStyle(Theme.ink).lineLimit(1)
            }
            .frame(width: 76).contentShape(Rectangle())
        }
        .buttonStyle(Shrink())
        .accessibilityLabel(name)
    }
}

extension String {
    var nonEmpty: String? { isEmpty ? nil : self }
}
