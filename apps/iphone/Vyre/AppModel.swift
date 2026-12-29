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
        case code(Accounts.Challenge)
        case ready(Session, Account)
    }

    private(set) var stage = Stage.starting
    private(set) var line = Session.Line.connecting
    private(set) var list: ChatList?
    /// Names of agents and people by id.
    private(set) var names: [String: String] = [:]
    /// The face saved for each agent, the one Vyre shows on every screen. Nil until the server was asked.
    private(set) var faces: [String: String]?
    /// What went wrong, in words for the person.
    var problem: String?
    private(set) var busy = false
    /// What was typed and not sent, by chat.
    var drafts: [String: String] = [:]
    /// What the next message answers, by chat.
    var replies: [String: Reply] = [:]
    /// Messages only this phone has, when a sign-out would lose them.
    var losing: Int?
    /// Kept so signing in again after the server ended it does not need the address typed twice.
    private(set) var lastAddress = ""

    private let accounts: Accounts
    private var watching: [Task<Void, Never>] = []
    private let network = NWPathMonitor()
    private var inFront = true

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
            guard path.status == .satisfied else { return }
            Task { @MainActor in await self?.networkBack() }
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

    func signIn(address typed: String, username: String, password: String) async {
        guard let address = ServerAddress(typed) else {
            problem = "That is not an address."
            return
        }
        lastAddress = typed
        await step { try await self.accounts.signIn(address, username: username, password: password) }
    }

    func confirm(_ challenge: Accounts.Challenge, code: String) async {
        await step { try await self.accounts.confirm(challenge, code: code) }
    }

    func backToSignIn() {
        problem = nil
        stage = .signIn
    }

    private func step(_ call: () async throws -> Accounts.Step) async {
        busy = true
        problem = nil
        defer { busy = false }
        do {
            switch try await call() {
            case .code(let challenge): stage = .code(challenge)
            case .signedIn(let account):
                guard let session = try await accounts.open(account) else { return backToSignIn() }
                await enter(session, account)
            }
        } catch {
            problem = Self.words(error)
        }
    }

    func signOut(losingUnsent: Bool = false) async {
        guard case .ready(_, let account) = stage else { return }
        do {
            switch try await accounts.signOut(account, losingUnsent: losingUnsent) {
            case .done:
                leave()
                drafts = [:]
                replies = [:]
                stage = .signIn
            case .unsent(let items):
                losing = items.count
            }
        } catch {
            problem = Self.words(error)
        }
    }

    // MARK: - the app comes and goes

    func front() async {
        inFront = true
        await start()
        if case .ready(let session, _) = stage {
            await session.wake()
            // a name or a face may have changed on another screen meanwhile
            if faces != nil { await readNames(session) }
        }
    }

    /// What is being sent gets the time the phone allows.
    func back() async {
        inFront = false
        guard case .ready(let session, _) = stage else { return }
        let app = UIApplication.shared
        var extra = UIBackgroundTaskIdentifier.invalid
        extra = app.beginBackgroundTask {
            app.endBackgroundTask(extra)
            extra = .invalid
        }
        await session.pause()
        while !inFront, extra != .invalid, await session.allUnsent().contains(where: { $0.state == .waiting }) {
            try? await Task.sleep(for: .seconds(1))
        }
        if extra != .invalid { app.endBackgroundTask(extra) }
        extra = .invalid
    }

    private func networkBack() async {
        guard inFront else { return }
        await accounts.wake()
        if case .ready(let session, _) = stage { await session.wake() }
    }

    // MARK: - what is shared by the screens

    private func enter(_ session: Session, _ account: Account) async {
        leave()
        stage = .ready(session, account)
        let lines = await session.lines()
        let lists = await session.chatList()
        watching = [
            Task { for await next in lines { self.lineChanged(next, account) } },
            Task {
                for await next in lists {
                    let new = self.unnamed(next)
                    self.list = next
                    if new { await self.readNames(session) }
                }
            },
        ]
        await session.wake()
        await readNames(session)
    }

    private func leave() {
        for task in watching { task.cancel() }
        watching = []
        list = nil
        names = [:]
        faces = nil
        line = .connecting
    }

    private func lineChanged(_ next: Session.Line, _ account: Account) {
        line = next
        guard case .signedOut(let refusal) = next else { return }
        lastAddress = account.address.url.absoluteString
        leave()
        problem = refusal.message
        stage = .signIn
    }

    /// Somebody is in the list whose name is not known yet.
    private func unnamed(_ list: ChatList) -> Bool {
        let rows = list.starred + list.today + list.yesterday + list.earlier
        return rows.contains { row in row.agents.contains { names[$0] == nil } }
    }

    private func readNames(_ session: Session) async {
        struct Ask: Encodable, Sendable {
            var limit = 100
            var teammates: String?
            var kind: String?
        }
        struct Agents: Decodable, Sendable {
            struct Agent: Decodable, Sendable { var agentId: String; var name: String; var face: String? }
            var agents: [Agent]
        }
        struct People: Decodable, Sendable {
            struct Person: Decodable, Sendable { var id: String; var name: String }
            var principals: [Person]
        }
        // without a name a row shows "Agent" or "Someone"; the next list asks again
        if let found: Agents = try? await session.call("agents.list", Ask(teammates: "include")) {
            for agent in found.agents { names[agent.agentId] = agent.name }
            faces = (faces ?? [:]).merging(found.agents.compactMap { a in a.face.map { (a.agentId, $0) } }) { $1 }
        } else if faces == nil {
            faces = [:]
        }
        if let found: People = try? await session.call("access.principals.list", Ask(kind: "person")) {
            for person in found.principals { names[person.id] = person.name }
        }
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
