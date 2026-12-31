import SwiftUI
import VyreKit

/// A task: what it is, whose it is, and Done.
struct TaskCard: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    @Environment(\.dismiss) private var dismiss
    let id: String
    @State private var answer: Answer
    @State private var sending = false

    init(id: String) {
        self.id = id
        _answer = State(initialValue: Answer("tasks.get", ["taskId": .string(id)]))
    }

    var body: some View {
        let task = answer.json["task"]
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if answer.known {
                    Text(verbatim: task["title"].text).font(.title2.bold()).accessibilityAddTraits(.isHeader)
                    if !task["summary"].text.isEmpty, task["summary"].text != task["title"].text { Text(verbatim: task["summary"].text).foregroundStyle(Theme.ink2) }
                    if !task["why"].text.isEmpty { Text(verbatim: task["why"].text).font(.subheadline).foregroundStyle(Theme.ink3) }
                    RowBox(raised: false) {
                        BoxRow(symbol: "checkmark.circle", name: "Status", value: TaskWords.state(task)) {}
                        BoxHair()
                        BoxRow(symbol: "person", name: "Assigned to", value: model.name(Party(kind: task["assigned"]["kind"].text, id: task["assigned"]["id"].text))) {}
                        if let due = task["due"].number {
                            BoxHair()
                            BoxRow(symbol: "calendar", name: "Due", value: TaskWords.due(due)) {}
                        }
                    }
                    .padding(.horizontal, -16)
                    HStack(spacing: 10) {
                        if !task.askChat.isEmpty {
                            Button("Open the chat") { here.go(.chat(task.askChat)) }.buttonStyle(Wide(go: false))
                        }
                        // a yes or no is given where all of it can be read
                        if task["kind"].text == "approve", here.asks.contains(where: { $0["id"].text == id }) {
                            Button("Review") { here.show(.ask(id)) }.buttonStyle(Wide())
                        } else if task["kind"].text == "work", !["done", "canceled"].contains(task["state"].text), task["assigned"]["id"].text == here.account.personId {
                            Button("Mark as done", action: done).buttonStyle(Wide()).disabled(sending)
                        }
                    }
                } else {
                    Calm(answer: answer, empty: "").padding(.horizontal, -22)
                }
            }
            .foregroundStyle(Theme.ink)
            .padding(20).padding(.top, 12)
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .presentationBackground(Theme.card)
        .follows(here.session, answer)
    }

    private func done() {
        sending = true
        Task {
            defer { sending = false }
            do {
                try await here.session.ask("tasks.transition", ["taskId": .string(id), "to": "done"])
                await here.session.lookAgain("tasks.my_work", "tasks.needs_you", "tasks.get")
                dismiss()
            } catch {
                model.said = AppModel.words(error)
            }
        }
    }
}

enum TaskWords {
    static func state(_ task: JSON) -> String {
        if task["blocked"].isTrue { return "Can not go on" }
        switch task["state"].text {
        case "todo": return "Open"
        case "doing": return "Being done"
        case "in_review": return "Being checked"
        case "awaiting_approval": return "Waits for a yes"
        case "done": return "Done"
        case "canceled": return "Stopped"
        default: return task["state"].text
        }
    }

    static func due(_ at: Double, now: Date = Date()) -> String {
        let (day, today) = (When.date(at), Calendar.current)
        if today.isDate(day, inSameDayAs: now) { return "Today" }
        if day < now { return "Late since \(day.formatted(.dateTime.day().month(.abbreviated)))" }
        if let next = today.date(byAdding: .day, value: 1, to: now), today.isDate(day, inSameDayAs: next) { return "Tomorrow" }
        return day.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated))
    }
}
