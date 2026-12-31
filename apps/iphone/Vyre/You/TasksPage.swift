import SwiftUI
import VyreKit

/// What this person has to do, by day, and what they gave to others.
struct TasksPage: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    @State private var mine = Answer("tasks.my_work", ["section": "open", "limit": 100])
    @State private var given = Answer("tasks.my_work", ["section": "assigned_by_me", "limit": 100])

    var body: some View {
        let open = mine.json["tasks"].list
        let others = given.json["tasks"].list.filter { task in
            !["done", "canceled"].contains(task["state"].text) && !open.contains { $0["id"].text == task["id"].text }
        }
        PlainPage(title: "Tasks") {
            if open.isEmpty && others.isEmpty { Calm(answer: mine, empty: "Nothing to do.") }
            ForEach(Self.days(open), id: \.0) { day, tasks in
                Heading(day)
                rows(tasks)
            }
            if !others.isEmpty {
                Heading("With others")
                rows(others)
            }
        }
        .follows(here.session, mine, given)
    }

    /// Late and today first, then what has a day, then the rest.
    static func days(_ tasks: [JSON], now: Date = Date()) -> [(String, [JSON])] {
        let end = Calendar.current.startOfDay(for: now).addingTimeInterval(24 * 3600)
        let due = tasks.filter { $0["due"].number != nil }.sorted { $0["due"].number! < $1["due"].number! }
        return [
            ("Today", tasks.filter { $0["yourTurn"].isTrue && $0["due"].number == nil } + due.filter { When.date($0["due"].number!) < end }),
            ("Later", due.filter { When.date($0["due"].number!) >= end }),
            ("No day", tasks.filter { $0["due"].number == nil && !$0["yourTurn"].isTrue }),
        ].filter { !$0.1.isEmpty }
    }

    private func rows(_ tasks: [JSON]) -> some View {
        ForEach(tasks, id: \.["id"].text) { task in
            if task != tasks.first { Hair() }
            Button { here.show(task["kind"].text == "approve" && here.asks.contains { $0["id"] == task["id"] } ? .ask(task["id"].text) : .task(task["id"].text)) } label: {
                Line(
                    title: Ask(task)?.title ?? task["title"].text, note: note(task), time: task["due"].number.map { TaskWords.due($0) } ?? "",
                    amber: task["state"].text == "awaiting_approval"
                ) { mark(task) }
            }
            .buttonStyle(RowPress())
        }
    }

    private func note(_ task: JSON) -> String {
        if task["state"].text == "awaiting_approval" { return task["approver"]["id"].text == here.account.personId ? "Waits for you" : "Waits for a yes" }
        let who = task["assigned"]["id"].text == here.account.personId ? "You" : model.name(Party(kind: task["assigned"]["kind"].text, id: task["assigned"]["id"].text))
        return task["state"].text == "todo" ? who : "\(who), \(TaskWords.state(task).lowercased())"
    }

    @ViewBuilder private func mark(_ task: JSON) -> some View {
        if task["assigned"]["kind"].text == "agent" {
            AgentFace(id: task["assigned"]["id"].text, size: 42, state: model.state(task["assigned"]["id"].text, here))
        } else {
            Square(symbol: "checkmark.circle")
        }
    }
}
