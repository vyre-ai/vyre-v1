import Observation
import SwiftUI
import VyreKit

/// The four pages that lie side by side.
enum Tab: String, CaseIterable, Identifiable {
    case home, chats, team, files
    var id: String { rawValue }
    var name: String { rawValue.capitalized }
    var symbol: String {
        switch self {
        case .home: "house"
        case .chats: "bubble.left"
        case .team: "person.2"
        case .files: "folder"
        }
    }
}

/// A page one step further in.
enum Route: Hashable {
    case chat(String)
    case folder(String, String)
    /// Everybody's files, the person's own drives, or one of their computers.
    case place(Place)
    case project(String)
    case you
    case page(YouPage)
    case compute
    case computer(String)
    case terminal(String)
    case screens
}

/// What stands half over a page.
enum Sheet: Hashable, Identifiable {
    case ask(String)
    case chat(String)
    case agent(String)
    case person(String)
    case task(String)
    case file(FileRef)
    var id: Self { self }
}

/// What stands over the whole page until it is closed.
enum Cover: Hashable, Identifiable {
    case new(NewStart)
    case search
    var id: Self { self }
}

/// Where the person is, and what more than one page looks at.
@MainActor @Observable
final class Here {
    let session: Session
    let account: Account
    var tab = Tab.home
    var path: [Route] = []
    var sheet: Sheet?
    var cover: Cover?
    /// Said for a moment at the foot of the page, with a way back.
    var toast: Toast?
    /// The message a chat goes to when it opens, or at once when it is open.
    var place: (chat: String, message: String)?
    /// Done when what stands over the page has gone: two of them can not change places at once.
    @ObservationIgnored private var after: (() -> Void)?

    let needs = Answer("tasks.needs_you", ["limit": 50])
    let working = Answer("engine.now")
    let agents = Answer("agents.list", ["limit": 100, "teammates": "include"])
    let machines = Answer("machines.list")
    let about = Answer("spaces.get")

    /// Who a chat that was started here is with, until the server says so.
    var startedWith: [String: Opening] = [:]

    init(session: Session, account: Account) {
        (self.session, self.account) = (session, account)
    }

    /// Goes to a page, and closes what stands over this one first.
    func go(_ route: Route) {
        leave { self.path.append(route) }
    }

    /// To one message, in the chat that stands there already or a new page.
    func go(to message: String, in chat: String) {
        place = (chat, message)
        if path.last == .chat(chat) { leave() } else { go(.chat(chat)) }
    }

    func show(_ next: Sheet) {
        // a plan is read and agreed to in its chat
        if case .ask(let id) = next, let task = asks.first(where: { $0["id"].text == id }), Ask(task)?.isPlan == true, !task.askChat.isEmpty { return go(.chat(task.askChat)) }
        leave { self.sheet = next }
    }

    /// Puts a page under what stands over this one, so it is there when that goes away.
    func goUnder(_ route: Route) {
        var quiet = Transaction()
        quiet.disablesAnimations = true
        withTransaction(quiet) { path.append(route) }
        leave()
    }

    func new(_ start: NewStart = NewStart()) {
        leave { self.cover = .new(start) }
    }

    func leave(then next: @escaping () -> Void = {}) {
        guard sheet != nil || cover != nil else { return next() }
        after = next
        (sheet, cover) = (nil, nil)
    }

    /// What stood over the page is gone.
    func left() {
        let next = after
        after = nil
        next?()
    }

    // MARK: - what the shared answers say

    /// The questions that wait for this person, oldest first.
    var asks: [JSON] {
        needs.json["items"].list
            // a yes that somebody else has to give is not for this person
            .filter { $0["task"]["kind"].text != "approve" || $0["yourTurn"].isTrue }
            .map { $0["task"] }.sorted { ($0["createdAt"].number ?? 0) < ($1["createdAt"].number ?? 0) }
    }

    /// The agents a person can talk to, their own assistant first.
    var mates: [JSON] {
        agents.json["agents"].list.filter { $0["kind"].text != "teammate" && $0["runtime"].text != "outside" }
            .sorted { ($0["kind"].text == "assistant" ? 0 : 1) < ($1["kind"].text == "assistant" ? 0 : 1) }
    }

    /// The one chat with this person's own assistant: the same one the web app's Home writes into (`threads.main`).
    struct MainChat: Equatable {
        let agentId: String
        let threadId: String
    }

    private var mainKey: String { "main-chat \(account.id)" }

    /// As it was last asked, so what is typed with no line still lands in it.
    var keptMainChat: MainChat? {
        guard let kept = UserDefaults.standard.stringArray(forKey: mainKey), kept.count == 2 else { return nil }
        return MainChat(agentId: kept[0], threadId: kept[1])
    }

    /// Asked from the server, which makes it the first time. Nil where the person has no assistant.
    func mainChat() async -> MainChat? {
        do {
            let agentId = try await session.ask("agents.assistant_of", ["personId": .string(account.personId)])["agentId"].text
            guard !agentId.isEmpty else { return nil }
            let threadId = try await session.ask("threads.main", ["agentId": .string(agentId), "idempotencyKey": .string(UUID().uuidString)])["thread"]["threadId"].text
            guard !threadId.isEmpty else { return keptMainChat }
            UserDefaults.standard.set([agentId, threadId], forKey: mainKey)
            return MainChat(agentId: agentId, threadId: threadId)
        } catch {
            return keptMainChat
        }
    }

    /// What this Space is called.
    var space: String { about.json["space"]["name"].text.isEmpty ? "Home" : about.json["space"]["name"].text }

    func agent(_ id: String) -> JSON? { agents.json["agents"].list.first { $0["agentId"].text == id } }

    func ask(in threadId: String) -> JSON? { asks.first { $0.askChat == threadId } }

    /// A chat with one person: the one there is, or a page for it. The chat itself is made with its first message.
    func write(to person: String, _ rows: [ChatRow]) {
        if let row = rows.first(where: { $0.person(account.personId) == person }) { return go(.chat(row.threadId)) }
        let place = Opening.newPlace()
        startedWith[place] = Opening(agentIds: [], personId: person)
        go(.chat(place))
    }

    /// What an agent works on now, or nil.
    func job(of agentId: String) -> JSON? { working.json["working"].list.first { $0["agentId"].text == agentId } }
}

extension JSON {
    /// The name of the work an agent does now, when it has one.
    var workWords: String { hasRealTitle(self["title"].text) ? self["title"].text : "Working" }

    /// The chat a waiting question belongs to.
    var askChat: String { self["askThreadId"].text.isEmpty ? self["threadId"].text : self["askThreadId"].text }
}
