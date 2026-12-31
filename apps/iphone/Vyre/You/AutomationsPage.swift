import SwiftUI
import VyreKit

/// What runs by itself: what it does, when it ran last, and a switch.
struct AutomationsPage: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    @State private var all = Answer("automations.list", ["limit": 200])
    @State private var changing: Set<String> = []

    var body: some View {
        let rows = all.json["automations"].list
        PlainPage(title: "Automations") {
            if rows.isEmpty { Calm(answer: all, empty: "Nothing runs by itself yet. Ask an agent to make an automation.") }
            ForEach(rows, id: \.["id"].text) { one in
                let id = one["id"].text
                VStack(alignment: .leading, spacing: 10) {
                    Toggle(isOn: Binding(get: { one["status"].text == "on" }, set: { set(id, $0) })) {
                        Text(verbatim: one["name"].text).font(.body.weight(.semibold))
                    }
                    .tint(Theme.on).disabled(changing.contains(id) || one["status"].text == "draft")
                    if let words = one["sentence"].text.nonEmpty ?? one["when"].text.nonEmpty {
                        Text(verbatim: words).font(.subheadline).foregroundStyle(Theme.ink2)
                    }
                    Text(verbatim: Self.last(one)).font(.footnote).foregroundStyle(one["failedInRow"].count > 0 ? Theme.amber : Theme.ink3)
                    if one["status"].text == "on" {
                        Button("Run it now") { run(id) }.buttonStyle(Quiet()).font(.subheadline.weight(.semibold)).disabled(changing.contains(id))
                    }
                }
                .foregroundStyle(Theme.ink)
                .padding(18).card().padding(.horizontal, 16).padding(.vertical, 6)
            }
        }
        .follows(here.session, all)
    }

    static func last(_ one: JSON) -> String {
        if one["status"].text == "draft" { return "Not finished yet. Finish it in Vyre on your computer." }
        let run = one["lastRun"]
        guard let at = run["at"].number else { return one["status"].text == "on" ? "Has not run yet" : "Off" }
        let went = ["failed", "error"].contains(run["status"].text)
        return went ? "Did not work, \(When.ago(at)). \(run["why"].text)" : "Ran \(When.ago(at))"
    }

    private func set(_ id: String, _ on: Bool) { act(id, "automations.set_enabled", ["automationId": .string(id), "enabled": .bool(on)]) }
    private func run(_ id: String) { act(id, "automations.run", ["automationId": .string(id), "idempotencyKey": .string("phone:" + UUID().uuidString)]) }

    private func act(_ id: String, _ capability: String, _ input: JSON) {
        changing.insert(id)
        Task {
            defer { changing.remove(id) }
            do { try await here.session.ask(capability, input) } catch { model.said = AppModel.words(error) }
            await here.session.lookAgain("automations.list")
        }
    }
}
