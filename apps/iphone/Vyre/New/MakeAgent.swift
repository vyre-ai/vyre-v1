import SwiftUI
import VyreKit

/// A new agent as Vyre drafted it from one sentence. Nothing is made until the person adds it.
struct AgentDraft {
    var name: String
    var face: String
    var role: String
    var team: String
    var instructions: String
    var onlyMe: Bool
    let similar: [String]
    /// The same one for every try, so a lost answer makes no second agent.
    let key = UUID().uuidString

    init(said: String, _ draft: JSON, taken: [JSON], onlyMe: Bool) {
        role = draft["role"].text.isEmpty ? said : draft["role"].text
        team = draft["team"].text
        instructions = draft["instructions"].text
        similar = draft["similar"].list.map { $0["name"].text }.filter { !$0.isEmpty }
        self.onlyMe = onlyMe
        name = JobName.suggest(said + " " + role, taken: taken.map { $0["name"].text }, role: role)
        face = Self.newFace(not: taken.map { $0["face"].text })
    }

    /// A face nobody here has, in a colour that is still free when there is one.
    static func newFace(not taken: [String]) -> String {
        let worn = taken.map { FaceRecipe(id: $0) }
        let free = FaceRecipe.madeColours.filter { colour in !worn.contains { $0.colour == colour } }
        let colour = (free.isEmpty ? FaceRecipe.madeColours : free).randomElement() ?? "sky"
        for _ in 0..<40 {
            let face = "f.\(FaceRecipe.shapeNames.randomElement() ?? "dome").\(colour).\(FaceRecipe.featureNames.randomElement() ?? "ears")"
            if !taken.contains(face) { return face }
        }
        return "f.dome.\(colour).ears"
    }
}

/// What a new agent is called until the person says otherwise: its job. The same words as in Vyre on the computer (lib/words/agent-name.ts).
enum JobName {
    private static let jobs: [(String, String)] = [
        ("book-?keep|\\bbooks\\b|transaction|reconcil|ledger|invoic|expense", "Bookkeeper"), ("youtube|video|podcast", "Producer"),
        ("website|web ?site|web page|\\bthe site\\b", "Webmaster"), ("develop|\\bcode\\b|engineer|\\bbugs?\\b", "Developer"),
        ("marketing|social media|campaign|\\bseo\\b", "Marketer"), ("design|\\blogo|\\bbrand", "Designer"),
        ("customers?\\b|help ?desk|support (desk|inbox|queue|tickets?|requests?)", "Support"),
        ("\\bsales\\b|prospect|\\bleads\\b", "Sales"), ("research|investigat", "Researcher"), ("recruit|hiring|candidate", "Recruiter"),
        ("\\blegal\\b|lawyer|\\bcontracts?\\b", "Paralegal"), ("\\bwriter\\b|\\bblog|newsletter", "Writer"),
        ("calendar|schedul|meetings?\\b", "Scheduler"), ("\\banaly|\\bdata\\b|\\breports?\\b", "Analyst"),
    ]

    static func suggest(_ about: String, taken: [String], role: String) -> String {
        let held = Set(taken.map { $0.trimmed.lowercased() })
        let said = about.lowercased()
        let job = jobs.first { said.range(of: $0.0, options: .regularExpression) != nil }?.1 ?? "Helper"
        return [job, "\(job) 2", "\(job) 3", "\(job) 4"].first { !held.contains($0.lowercased()) } ?? job
    }
}

/// The drafted agent, with everything that can be changed before it starts.
struct MakeAgent: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    @State var draft: AgentDraft
    let back: () -> Void
    @State private var busy = false
    @State private var trouble: String?

    var body: some View {
        VStack(spacing: 14) {
            Button { withAnimation(.snappy) { draft.face = AgentDraft.newFace(not: here.agents.json["agents"].list.map { $0["face"].text } + [draft.face]) } } label: {
                FaceView(id: draft.face, size: 112, state: .awake)
            }
            .buttonStyle(Shrink())
            .accessibilityLabel("Another face")
            Text("Press the face for another one").font(.footnote).foregroundStyle(Theme.ink3)
            TextField("Name", text: $draft.name)
                .font(.title.bold()).multilineTextAlignment(.center).submitLabel(.done)
                .onChange(of: draft.name) { _, name in if name.count > 14 { draft.name = String(name.prefix(14)) } }
            VStack(alignment: .leading, spacing: 0) {
                field("Its job", $draft.role)
                if !draft.instructions.isEmpty {
                    Divider()
                    field("What it is told", $draft.instructions)
                }
                Divider()
                Toggle("Only you see it", isOn: $draft.onlyMe).tint(Theme.on).padding(16)
            }
            .background(Theme.soft, in: RoundedRectangle(cornerRadius: 24))
            if !draft.similar.isEmpty {
                Text("Someone like this is here already: \(draft.similar.formatted(.list(type: .and))).").font(.footnote).foregroundStyle(Theme.ink3)
            }
            if let trouble { Text(trouble).font(.footnote).foregroundStyle(Theme.amber).multilineTextAlignment(.center) }
            Button(draft.name.trimmed.isEmpty ? "Add" : "Add \(draft.name.trimmed)", action: add)
                .buttonStyle(Wide()).disabled(busy || draft.name.trimmed.isEmpty).opacity(busy ? 0.6 : 1)
            Button("Back", action: back).font(.subheadline.weight(.medium)).buttonStyle(Quiet())
        }
        .foregroundStyle(Theme.ink)
        .padding(20)
    }

    private func field(_ name: String, _ text: Binding<String>) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(name).font(.footnote).foregroundStyle(Theme.ink3)
            TextField(name, text: text, axis: .vertical).lineLimit(1...8)
        }
        .padding(16)
    }

    private func add() {
        busy = true
        trouble = nil
        Task {
            defer { busy = false }
            do {
                let made = try await here.session.ask(
                    "agents.create",
                    JSON.fields([
                        "name": .string(draft.name.trimmed), "role": .string(draft.role.trimmed), "face": .string(draft.face),
                        "team": .string(draft.team), "instructions": .string(draft.instructions),
                        "sharing": draft.onlyMe ? "me" : "everyone", "idempotencyKey": .string("phone-agent:" + draft.key),
                    ]))
                let id = made["agent"]["agentId"].text
                model.drafts[NewPage.key] = ""
                await here.session.lookAgain("agents.list")
                // it says hello in its own first chat; when it can not, its card opens instead
                if let hello = try? await here.session.ask("engine.hello", ["agentId": .string(id)]), !hello["threadId"].text.isEmpty {
                    here.goUnder(.chat(hello["threadId"].text))
                } else {
                    here.show(.agent(id))
                }
            } catch {
                trouble = AppModel.words(error)
            }
        }
    }
}
