import SwiftUI
import VyreKit

/// The model one agent answers with in one chat.
struct ChatModelPage: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let threadId: String
    let agentId: String
    @State private var models: Answer
    @State private var saving = false

    init(threadId: String, agentId: String) {
        (self.threadId, self.agentId) = (threadId, agentId)
        _models = State(initialValue: Answer("engine.models.list", ["threadId": .string(threadId), "agentId": .string(agentId)]))
    }

    var body: some View {
        let all = models.json["models"].list
        let picked = Self.picked(models.json)
        InsidePage(title: "Model") {
            if all.isEmpty { Calm(answer: models, empty: "No AI account is connected.") }
            ForEach(Array(all.enumerated()), id: \.offset) { _, one in
                if one != all.first { Hair() }
                PickRow(title: one["title"].text, note: one["allowed"].isTrue ? "" : ModelPage.why(one["reason"].text), on: one == picked) {
                    Square(symbol: "sparkle")
                } press: { pick(one) }
                    .disabled(!one["allowed"].isTrue || saving).opacity(one["allowed"].isTrue ? 1 : 0.45)
            }
            if !all.isEmpty { InsideNote("From the next answer of \(model.name(Party(kind: "agent", id: agentId))) in this chat.") }
        }
        .follows(here.session, models)
    }

    /// What was picked for this chat, else what the account uses by itself.
    static func picked(_ answer: JSON) -> JSON? {
        let all = answer["models"].list
        guard let name = answer["picked"]["model"].text.nonEmpty else { return all.first { $0["isDefault"].isTrue } }
        return all.first { $0["model"].text == name || $0["alias"].text == name }
    }

    private func pick(_ one: JSON) {
        saving = true
        Task {
            defer { saving = false }
            do {
                try await here.session.ask(
                    "engine.set_model",
                    ["threadId": .string(threadId), "agentId": .string(agentId), "model": one["model"], "provider": one["provider"]])
            } catch { model.said = AppModel.words(error) }
            await here.session.lookAgain("engine.models.list", "threads.get")
        }
    }
}

/// How much the agents of a chat do without asking.
struct AlonePage: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let threadId: String
    let thread: Answer
    @State private var saving = false
    @State private var sure = false

    private static let ways: [(id: String, name: String, note: String)] = [
        ("auto", "Auto", "Works alone. Waits for you before others would see something, and before it pays"),
        ("ask", "Ask first", "Says what it will change and waits for your yes"),
        ("plan", "Plan", "Reads and plans, and changes nothing until you say yes"),
        ("never", "Never ask", "Sends mail by itself too. Does not pay, publish or share"),
    ]

    static func name(_ mode: String) -> String { ways.first { $0.id == (mode.isEmpty ? "auto" : mode) }?.name ?? "" }

    var body: some View {
        let now = thread.json["thread"]["mode"].text.nonEmpty ?? "auto"
        InsidePage(title: "What it does alone") {
            ForEach(Self.ways, id: \.id) { way in
                if way.id != "auto" { Divider().padding(.leading, 20) }
                Button { if way.id == "never" { sure = true } else { set(way.id) } } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(way.name).font(.body.weight(.semibold))
                            Text(way.note).font(.subheadline).foregroundStyle(Theme.ink3)
                        }
                        Spacer(minLength: 8)
                        Image(systemName: "checkmark").fontWeight(.semibold).opacity(now == way.id ? 1 : 0)
                    }
                    .foregroundStyle(Theme.ink).padding(.horizontal, 20).padding(.vertical, 10).frame(minHeight: 58)
                    .accessibilityElement(children: .combine)
                }
                .buttonStyle(RowPress()).disabled(saving)
                .accessibilityAddTraits(now == way.id ? .isSelected : [])
            }
            InsideNote("This counts for this chat only.")
        }
        .confirmationDialog("Never ask in this chat?", isPresented: $sure, titleVisibility: .visible) {
            Button("Never ask") { set("never") }
        } message: {
            Text("It works until it is done, and mail and texts go out without your yes.")
        }
    }

    private func set(_ mode: String) {
        saving = true
        Task {
            defer { saving = false }
            do { try await here.session.ask("threads.set_mode", ["threadId": .string(threadId), "mode": .string(mode)]) } catch { model.said = AppModel.words(error) }
            await here.session.lookAgain("threads.get")
        }
    }
}

/// The computers this chat can run on.
struct ChatRunsOn: View {
    @Environment(Here.self) private var here
    let threadId: String
    let agentId: String
    let title: String
    let runs: Answer

    var body: some View {
        let all = here.machines.json["machines"].list
        InsidePage(title: "Runs on") {
            if let moving = Moving(runs.json), let next = moving.next {
                let job = job(moving, next)
                if moving.mayMove {
                    MoveTargets(job: job, all: all) { here.leave() }
                } else {
                    let name = all.first { $0["machineId"].text == next }?.machineName ?? "the server"
                    InsideNote("Shared work stays on \(name), so it goes on when your computers sleep.")
                }
            } else {
                Calm(answer: runs, empty: "This chat has not run yet.")
            }
        }
    }

    private func job(_ moving: Moving, _ on: String) -> Job {
        var job = Job(["agentId": .string(agentId), "threadId": .string(threadId), "title": .string(title)], on: on)
        job.moving = moving
        return job
    }
}

/// Somebody else comes into the chat.
struct AddPerson: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    @Environment(\.dismiss) private var dismiss
    let threadId: String
    let has: [String]
    @State private var people = Answer("access.principals.list", ["kind": "person", "status": "active", "limit": 100])
    @State private var asked: JSON?
    @State private var adding = false

    var body: some View {
        let others = people.json["principals"].list.filter { !has.contains($0["id"].text) && $0["id"].text != here.account.personId }
        InsidePage(title: "Add a person") {
            if others.isEmpty { Calm(answer: people, empty: "Everybody in this Space is here already.") }
            ForEach(others, id: \.["id"].text) { one in
                if one != others.first { Hair() }
                Button { asked = one } label: {
                    Line(title: one["name"].text, note: one["title"].text) { PersonMark(id: one["id"].text, name: one["name"].text) }
                }
                .buttonStyle(RowPress()).disabled(adding)
            }
        }
        .follows(here.session, people)
        .confirmationDialog("Add \(asked?["name"].text ?? "")?", isPresented: Binding(get: { asked != nil }, set: { if !$0 { asked = nil } }), titleVisibility: .visible, presenting: asked) { one in
            Button("From now on") { add(one, all: false) }
            Button("With everything before") { add(one, all: true) }
        } message: { _ in
            Text("The chat becomes a shared one. It then runs on the server, not on your computer.")
        }
    }

    private func add(_ one: JSON, all: Bool) {
        adding = true
        Task {
            defer { adding = false }
            do {
                try await here.session.ask("threads.members.add", ["threadId": .string(threadId), "personId": one["id"], "fromStart": .bool(all)])
                await here.session.lookAgain("threads.get", "engine.placement.options")
                here.toast = Toast(words: "\(one["name"].text) is in this chat now")
                dismiss()
            } catch { model.said = AppModel.words(error) }
        }
    }
}

/// A page inside a sheet: its name in the bar, and rows.
struct InsidePage<Content: View>: View {
    let title: String
    @ViewBuilder var content: Content

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) { content }
                .frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 8)
        }
        .background(Theme.card)
        .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
    }
}

struct InsideNote: View {
    let words: String
    init(_ words: String) { self.words = words }

    var body: some View {
        Text(verbatim: words).font(.footnote).foregroundStyle(Theme.ink3).padding(.horizontal, 22).padding(.top, 12)
    }
}
