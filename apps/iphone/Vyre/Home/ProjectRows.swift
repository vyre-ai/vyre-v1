import SwiftUI
import VyreKit

/// Projects as rows: the mark, what happens now, and how far it is.
struct ProjectRows: View {
    @Environment(Here.self) private var here
    let projects: Answer
    let goals: Answer
    var most = 1000

    var body: some View {
        let rows = projects.json["projects"].list.filter { $0["archivedAt"].number == nil }.prefix(most).map(Row.init)
        if rows.isEmpty {
            Calm(answer: projects, empty: "No projects yet.")
        } else {
            Rows(items: Array(rows), from: 80) { row in
                Button { here.go(.project(row.id)) } label: { view(row) }.buttonStyle(RowPress())
            }
        }
    }

    private struct Row: Identifiable {
        let project: JSON
        var id: String { project["projectId"].text }
        init(_ project: JSON) { self.project = project }
    }

    private func view(_ row: Row) -> some View {
        let goal = goals.json["goals"].list.first { $0["projectId"].text == row.id }
        let stops = goal?["stops"]
        // a name alone sits level with its mark; with more under it, the rows start at the top
        let alone = words(row.project, goal).isEmpty && goal?["updatedAt"].number == nil && (stops?["total"].number ?? 0) <= 0
        return HStack(alignment: alone ? .center : .top, spacing: 14) {
            ProjectMark(mark: row.project["mark"].text)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline) {
                    Text(verbatim: row.project["title"].text).font(.body.weight(.semibold)).lineLimit(1)
                    Spacer(minLength: 4)
                    if let at = goal?["updatedAt"].number { Text(When.short(When.date(at))).font(.footnote).foregroundStyle(Theme.ink3) }
                }
                if !words(row.project, goal).isEmpty {
                    Text(verbatim: words(row.project, goal)).font(.subheadline).foregroundStyle(Theme.ink3).lineLimit(1)
                }
                if let stops, let done = stops["done"].number, let total = stops["total"].number, total > 0 {
                    HStack(spacing: 10) {
                        Capsule().fill(Theme.soft).frame(width: 116, height: 4)
                            .overlay(alignment: .leading) { Capsule().fill(Theme.ink).frame(width: 116 * min(1, done / total)) }
                        Text("\(Int(done)) of \(Int(total))").font(.footnote.weight(.medium)).foregroundStyle(Theme.ink3)
                    }
                    .padding(.top, 4)
                }
            }
        }
        .foregroundStyle(Theme.ink)
        .padding(.horizontal, 20).padding(.vertical, 9)
        .accessibilityElement(children: .combine)
    }

    private func words(_ project: JSON, _ goal: JSON?) -> String {
        if let asks = goal?["blocked"]["short"].text, !asks.isEmpty { return asks }
        if let now = goal?["now"].text, !now.isEmpty { return now }
        if project["lateTasks"].count > 0 { return project["lateTasks"].count == 1 ? "1 task is late" : "\(project["lateTasks"].count) tasks are late" }
        if !project["summary"].text.isEmpty { return project["summary"].text }
        let open = project["openTasks"].count
        return open == 0 ? "" : open == 1 ? "1 open task" : "\(open) open tasks"
    }
}

/// The small picture a project has, white on ink.
struct ProjectMark: View {
    let mark: String
    var size: CGFloat = 46

    var body: some View {
        Image(systemName: Self.symbols[mark] ?? "folder").font(.system(size: size * 0.4, weight: .medium))
            .foregroundStyle(Theme.actInk)
            .frame(width: size, height: size)
            .background(Theme.act, in: Circle())
            .accessibilityHidden(true)
    }

    private static let symbols = [
        "folder": "folder", "globe": "globe", "phone": "phone", "mail": "envelope", "chat": "bubble.left", "calendar": "calendar",
        "chart": "chart.bar", "money": "dollarsign", "cart": "cart", "people": "person.2", "building": "building.2",
        "scales": "scalemass", "book": "book", "pen": "pencil", "camera": "camera", "code": "chevron.left.forwardslash.chevron.right",
        "wrench": "wrench.adjustable", "truck": "truck.box", "heart": "heart", "rocket": "paperplane", "star": "star", "flag": "flag",
    ]
}
