import Foundation
import Network
import Observation
import UIKit
import VyreKit

/// Who is signed in and what every screen shares. All the work is in VyreKit; this only holds what is shown.
@MainActor @Observable
final class AppModel {
    enum Stage {
        case starting
        /// The phone has not been unlocked since it started, so the sign-in cannot be read yet.
        case locked
        case signIn
        case ready(Session, Account)
    }

    private(set) var stage = Stage.starting
    private(set) var line = Session.Line.connecting
    /// Set when there has been no line for so long that it is worth a word.
    private(set) var trouble: NoLine.Trouble?
    private(set) var list: ChatList?
    /// Names of agents and people by id.
    private(set) var names: [String: String] = [:]
    /// The server has said who there is. Until then a name that is missing may still come.
    private var agentsKnown = false
    private var peopleKnown = false
    /// The face saved for each agent, the one Vyre shows on every screen. Nil until the server was asked.
    private(set) var faces: [String: String]?
    /// What was typed and not sent, by chat.
    var drafts: [String: String] = [:]
    /// The other Spaces this phone is signed in to.
    private(set) var others: [Account] = []
    /// What was typed in the Spaces that are not open now.
    @ObservationIgnored private var draftsElsewhere: [String: [String: String]] = [:]
    /// What the next message answers, by chat.
    var replies: [String: Reply] = [:]
    /// The message whose words are being changed, by chat.
    var edits: [String: Editing] = [:]
    /// Something was not done, in the server's words, said over whatever page is open.
    var said: String?
    /// Messages only this phone has, when a sign-out would lose them.
    var losing: Int?
    /// The pages before a sign-in.
    @ObservationIgnored private(set) lazy var way = WayIn(accounts) { [weak self] account in await self?.signedIn(account) }

    private let accounts: Accounts
    private var watching: [Task<Void, Never>] = []
    private let network = NWPathMonitor()
    private var inFront = false
    private var backs = 0
    /// The interfaces the phone last went out by.
    private var route: String?
    @ObservationIgnored private var gone = NoLine()
    @ObservationIgnored private var looking: Task<Void, Never>?

    init() {
        var root = URL.applicationSupportDirectory.appending(path: "Vyre", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? root.setResourceValues(values)
        accounts = Accounts(
            root: root, secrets: KeychainSecrets(), sockets: WebSocketOpener(), deviceName: UIDevice.current.name,
            appVersion: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0")
        network.pathUpdateHandler = { [weak self] path in
            let there = path.status == .satisfied
            let route = there ? path.availableInterfaces.first.map { "\($0.name)" } : nil
            Task { @MainActor in
                self?.gap { $0.network(there, at: $1) }
                if there { await self?.networkBack(route) }
            }
        }
        network.start(queue: .main)
    }

    func start() async {
        // finishes a sign-out that was made without a connection
        await accounts.wake()
        switch stage {
        case .starting, .locked: break
        default: return
        }
        do {
            if let account = try await accounts.all().first, let session = try await accounts.open(account) {
                await enter(session, account)
            } else {
                stage = .signIn
            }
        } catch {
            stage = .locked
        }
    }

    // MARK: - signing in and out

    private func signedIn(_ account: Account) async {
        await turn(to: account)
        guard case .ready = stage else { return way.again(address: account.address.shown, problem: "That did not work. Try again.") }
        way.again()
    }

    /// Opens another Space. The one that is open sends what it has and rests.
    func turn(to account: Account) async {
        guard let session = try? await accounts.open(account) else {
            await readOthers()
            return
        }
        if case .ready(let was, let old) = stage {
            rest(old)
            await was.pause("switched company")
        }
        (drafts, replies, edits) = (draftsElsewhere.removeValue(forKey: account.id) ?? [:], [:], [:])
        try? await accounts.front(account)
        await enter(session, account)
    }

    /// What is half written stays with the Space it was written in.
    private func rest(_ account: Account) {
        (draftsElsewhere[account.id], drafts, stage) = (drafts, [:], .signIn)
    }

    /// Signing in to one more. The way back is on that page.
    func addSpace() {
        guard case .ready(_, let account) = stage else { return }
        rest(account)
        way.again()
        before = account
    }

    /// The Space that was open when another one was to be added.
    private(set) var before: Account?

    func backToSpace() async {
        guard let account = before else { return }
        before = nil
        await turn(to: account)
    }

    func session(_ account: Account) async -> Session? { try? await accounts.open(account) }

    private func readOthers() async {
        guard case .ready(_, let account) = stage else { return }
        others = ((try? await accounts.all()) ?? []).filter { $0.id != account.id }
    }

    func signOut(losingUnsent: Bool = false) async {
        guard case .ready(_, let account) = stage else { return }
        do {
            switch try await accounts.signOut(account, losingUnsent: losingUnsent) {
            case .done:
                leave()
                Seen.forget(account)
                drafts = [:]
                (replies, edits) = ([:], [:])
                stage = .signIn
                // somebody who is in more than one Space stays in the others
                if let next = try? await accounts.all().first { await turn(to: next) }
            case .unsent(let items):
                losing = items.count
            }
        } catch {
            said = Self.words(error)
        }
    }

    // MARK: - the app comes and goes

    func front() async {
        inFront = true
        gap { $0.front(at: $1) }
        await start()
        if case .ready(let session, _) = stage {
            await session.wake()
        }
    }

    /// The line stays up, and what is being sent goes on, for as long as the phone allows: a short trip to another app ends nothing.
    func back() async {
        inFront = false
        backs += 1
        let this = backs
        gap { gap, _ in gap.back() }
        guard case .ready(let session, _) = stage else { return }
        let app = UIApplication.shared
        var extra = UIBackgroundTaskIdentifier.invalid
        extra = app.beginBackgroundTask {
            app.endBackgroundTask(extra)
            extra = .invalid
        }
        // a few seconds are kept back to close it cleanly before the phone puts the app to sleep
        let last = ContinuousClock.now + .seconds(25)
        while !inFront, this == backs, extra != .invalid, app.backgroundTimeRemaining > 5, ContinuousClock.now < last {
            try? await Task.sleep(for: .milliseconds(500))
        }
        if !inFront, this == backs { await session.pause("the phone was about to put the app to sleep") }
        while !inFront, this == backs, extra != .invalid, await session.allUnsent().contains(where: { $0.state == .waiting }) {
            try? await Task.sleep(for: .seconds(1))
        }
        if extra != .invalid { app.endBackgroundTask(extra) }
        extra = .invalid
    }

    private func networkBack(_ by: String?) async {
        let changed = route != nil && by != nil && by != route
        if by != nil { route = by }
        if case .ready(let session, _) = stage, changed { await session.renew("the network changed") }
        guard inFront else { return }
        await accounts.wake()
        if case .ready(let session, _) = stage { await session.wake() }
    }

    // MARK: - what is shared by the screens

    private func enter(_ session: Session, _ account: Account) async {
        leave()
        before = nil
        stage = .ready(session, account)
        await readOthers()
        gap { $0.another(at: $1) }
        let lines = await session.lines()
        let heard = await session.heard()
        let lists = await session.chatList()
        watching = [
            Task { for await next in lines { self.lineChanged(next, account) } },
            Task { for await yes in heard { self.gap { gap, _ in gap.call(answered: yes) } } },
            Task { for await next in lists { self.list = next } },
            // kept on the phone like every answer, so a face has its name as soon as the app opens
            Task {
                for await next in await session.look("agents.list", ["limit": 100, "teammates": "include"]) { self.readAgents(next) }
            },
            Task {
                for await next in await session.look("access.principals.list", ["kind": "person", "limit": 100]) {
                    for person in next.answer?["principals"].list ?? [] { self.names[person["id"].text] = person["name"].text }
                    if next.fresh || next.failed != nil { self.peopleKnown = true }
                }
            },
        ]
        await session.wake()
    }

    private func leave() {
        for task in watching { task.cancel() }
        watching = []
        list = nil
        names = [:]
        (agentsKnown, peopleKnown) = (false, false)
        faces = nil
        line = .connecting
    }

    private func lineChanged(_ next: Session.Line, _ account: Account) {
        line = next
        gap { $0.line(open: next == .live, at: $1) }
        guard case .signedOut(let refusal) = next else { return }
        leave()
        rest(account)
        way.again(address: account.address.shown, problem: refusal.message)
        // the other Spaces are still open
        before = others.first
    }

    /// Why nothing comes, for a page whose question just failed.
    var cause: NoLine.Trouble { gone.cause }

    /// Something happened to the line: looks whether it is worth a word now, and again when it may become so.
    private func gap(_ change: (inout NoLine, Double) -> Void) {
        change(&gone, ProcessInfo.processInfo.systemUptime)
        tellTrouble()
        looking?.cancel()
        guard let due = gone.due, trouble == nil else { return }
        looking = Task {
            try? await Task.sleep(for: .seconds(max(0, due - ProcessInfo.processInfo.systemUptime) + 0.05))
            if !Task.isCancelled { tellTrouble() }
        }
    }

    private func tellTrouble() {
        let now = gone.trouble(at: ProcessInfo.processInfo.systemUptime)
        if now != trouble { trouble = now }
    }

    private func readAgents(_ look: Look) {
        if look.fresh || look.failed != nil { agentsKnown = true }
        guard let all = look.answer?["agents"].list else {
            // no line yet: a face is better than none, and is put right when the answer comes
            if look.failed != nil, faces == nil { faces = [:] }
            return
        }
        for agent in all { names[agent["agentId"].text] = agent["name"].text }
        faces = Dictionary(all.compactMap { $0["face"].text.isEmpty ? nil : ($0["agentId"].text, $0["face"].text) }) { $1 }
    }

    /// Every chat of the list, the pinned ones first.
    var rows: [ChatRow] { list.map { $0.starred + $0.today + $0.yesterday + $0.earlier } ?? [] }

    /// With the archived ones.
    var all: [ChatRow] { rows + (list?.archived ?? []) }

    func row(_ threadId: String) -> ChatRow? { all.first { $0.threadId == threadId } }

    /// The one name of a chat, for every page. Nil while a name it needs is not here yet: then its place stays quiet.
    func title(_ row: ChatRow) -> String? {
        row.name(me) { id in
            let agent = row.agents.contains(id)
            return names[id] ?? ((agent ? agentsKnown : peopleKnown) ? name(Party(kind: agent ? "agent" : "person", id: id)) : nil)
        }
    }

    /// The name of the chat a job is in.
    func title(_ job: Job) -> String { job.title ?? row(job.threadId).flatMap(title) ?? (job.agentId.isEmpty ? " " : name(Party(kind: "agent", id: job.agentId))) }

    /// The signed-in person.
    var me: String { if case .ready(_, let account) = stage { account.personId } else { "" } }

    /// Who is in a chat, for a row that has no words yet.
    func who(_ row: ChatRow) -> String {
        hasRealTitle(row.title) ? row.agents.map { name(Party(kind: "agent", id: $0)) }.formatted(.list(type: .and, width: .narrow)) : ""
    }

    func name(_ party: Party) -> String { names[party.id] ?? (party.kind == "agent" ? "Agent" : "Someone") }

    static func words(_ error: any Error) -> String {
        guard let error = error as? CallError else { return "That did not work. Try again." }
        switch error {
        case .unreachable: return "Can't reach that address. Check it and your connection."
        case .notVyre: return "That address does not answer like a Vyre."
        case .busy(let refusal), .signedOut(let refusal), .vaultLocked(let refusal), .refused(let refusal):
            return refusal.message
        }
    }
}
