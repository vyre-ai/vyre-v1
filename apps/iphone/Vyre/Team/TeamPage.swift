import SwiftUI
import VyreKit

/// The agents and the people of this Space, and what was last said in the Forum.
struct TeamPage: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    @State private var posts = Answer("forum.feed", ["limit": 30])
    @State private var people = Answer("access.principals.list", ["kind": "person", "status": "active", "limit": 100])
    @State private var around = Answer("devices.presence")

    var body: some View {
        MainPage(title: "Team") {
            ForumRow(posts: posts)
            Heading("Agents")
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), alignment: .top), count: 3), spacing: 10) {
                ForEach(here.mates, id: \.["agentId"].text) { agent in
                    let id = agent["agentId"].text
                    Mate(id: id, size: 62, state: model.state(id, here), words: model.words(id, here))
                }
                Button { here.new(NewStart(making: true)) } label: {
                    VStack(spacing: 8) {
                        Image(systemName: "plus").font(.title2).foregroundStyle(Theme.ink2)
                            .frame(width: 62, height: 62).background(Theme.soft, in: Circle())
                        Text("New agent").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink)
                    }
                    .frame(maxWidth: .infinity).padding(.vertical, 6).contentShape(Rectangle())
                }
                .buttonStyle(Shrink())
            }
            .padding(.horizontal, 10).padding(.top, 6)
            if !here.agents.known { Calm(answer: here.agents, empty: "") }
            let others = people.json["principals"].list.filter { $0["id"].text != here.account.personId }
            Heading("People")
            if others.isEmpty { Calm(answer: people, empty: "Only you so far.") }
            ForEach(others, id: \.["id"].text) { person in
                let id = person["id"].text
                let is_ = around.json["people"].list.first { $0["personId"].text == id }
                if id != others.first?["id"].text { Hair() }
                Button { here.show(.person(id)) } label: {
                    Line(title: person["name"].text, note: Presence.words(is_)) {
                        PersonMark(id: id, name: person["name"].text, here: is_?["state"].text == "online")
                    }
                }
                .buttonStyle(RowPress())
            }
        }
        .follows(here.session, posts, people)
        .follows(here.session, around, every: 60)
    }
}

/// Who is around, in words.
enum Presence {
    static func words(_ person: JSON?) -> String {
        guard let person else { return "" }
        switch person["state"].text {
        case "online": return "Here now"
        case "away":
            if let until = person["awayUntil"].number { return "Back \(When.until(until))" }
            return "Away"
        default:
            if let seen = person["lastSeenAt"].number { return "Last here \(When.ago(seen))" }
            return "Not here now"
        }
    }
}

extension AppModel {
    /// The agent that asks, known from the chat it asks in.
    func asker(_ task: JSON) -> String? { row(task.askChat)?.agents.first }

    func state(_ agentId: String, _ here: Here) -> FaceState {
        if here.asks.contains(where: { asker($0) == agentId }) { return .needs }
        if here.job(of: agentId) != nil { return .working }
        return here.agent(agentId)?["status"].text == "paused" ? .resting : .idle
    }

    /// What it does, in a word or two.
    func words(_ agentId: String, _ here: Here) -> String {
        if here.asks.contains(where: { asker($0) == agentId }) { return "Waits for you" }
        if let job = here.job(of: agentId) { return job.workWords }
        return here.agent(agentId)?["status"].text == "paused" ? "Paused" : "Free"
    }
}

/// The last word in the Forum, and how many are new since it was opened on this phone.
private struct ForumRow: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let posts: Answer
    @State private var seen = 0.0

    var body: some View {
        let all = posts.json["posts"].list
        let new = all.filter { ($0["createdAt"].number ?? 0) > seen && $0["by"]["id"].text != here.account.personId }.count
        Button { here.go(.page(.forum)) } label: {
            HStack(spacing: 16) {
                Image(systemName: "bubble.left.and.bubble.right").foregroundStyle(Theme.ink2).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Forum").font(.callout.weight(.semibold))
                    if let last = all.first {
                        Text(verbatim: "\(model.name(Party(kind: last["by"]["kind"].text, id: last["by"]["id"].text))): \(last["body"].text)")
                            .font(.subheadline).foregroundStyle(Theme.ink3).lineLimit(1)
                    } else {
                        Text(posts.known ? "Nothing said yet" : "Loading").font(.subheadline).foregroundStyle(Theme.ink3)
                    }
                }
                Spacer(minLength: 4)
                if new > 0 { Text("\(new) new").font(.subheadline).foregroundStyle(Theme.ink3).fixedSize() }
                Arrow()
            }
            .foregroundStyle(Theme.ink)
            .padding(.horizontal, 18).padding(.vertical, 12)
            .card()
            .contentShape(Rectangle())
        }
        .buttonStyle(Shrink())
        .padding(.horizontal, 14).padding(.top, 12)
        .onAppear { seen = Seen.forum(here.account) }
    }
}

/// When the person last opened the Forum here. Only a time, nothing of what was said.
enum Seen {
    static func forum(_ account: Account) -> Double { UserDefaults.standard.double(forKey: "forum " + account.id) }
    static func forget(_ account: Account) { UserDefaults.standard.removeObject(forKey: "forum " + account.id) }
    static func forum(_ account: Account, _ at: Double) { UserDefaults.standard.set(at, forKey: "forum " + account.id) }
}
