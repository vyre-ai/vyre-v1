import Observation
import SwiftUI
import VyreKit

/// The way in, from the first opening to a signed-in account: by the code on the computer, or by hand.
@MainActor @Observable
final class WayIn {
    enum Step: Hashable { case scan, team(Team), number(String), address, company(Team), code(Accounts.Challenge) }

    /// Said over the camera, with a way on.
    struct Card: Equatable {
        let title: String
        let line: String
    }

    var path: [Step] = []
    var address = ""
    /// What went wrong, in words, on the page that is open.
    var problem: String?
    var card: Card?
    /// A picture was read that is not from Vyre.
    private(set) var hint: String?
    /// The camera was refused.
    private(set) var mayAllowCamera = false
    private(set) var busy = false

    @ObservationIgnored private let accounts: Accounts
    @ObservationIgnored private let done: (Account) async -> Void
    @ObservationIgnored private var scanned: (code: ScanCode, key: PhoneKey)?
    @ObservationIgnored private var knock: Knock?

    init(_ accounts: Accounts, done: @escaping (Account) async -> Void) {
        (self.accounts, self.done) = (accounts, done)
    }

    /// From the beginning. After the server ended a sign-in the address is there already, and why it ended.
    func again(address: String = "", problem: String? = nil) {
        (self.address, self.problem, card, hint, mayAllowCamera, busy, scanned, knock) = (address, problem, nil, nil, false, false, nil, nil)
        path = address.isEmpty ? [] : [.address]
    }

    // MARK: - by the code

    func scan() {
        (problem, card, hint) = (nil, nil, nil)
        path = [.scan]
    }

    /// What the camera read. It is called many times a second.
    func found(_ text: String) {
        guard path.last == .scan, card == nil, !busy else { return }
        do {
            let code = try ScanCode(text)
            hint = nil
            busy = true
            Task {
                defer { busy = false }
                do {
                    let team = try await accounts.team(at: code.address)
                    guard path.last == .scan else { return }
                    scanned = (code, PhoneKey())
                    path.append(.team(team))
                } catch { card = Card(title: "Can't reach your team", line: AppModel.words(error)) }
            }
        } catch ScanCode.Trouble.notVyre {
            hint = "That is not a code from Vyre."
        } catch {
            card = Card(title: error == .relay ? "This app can not open that address yet" : "That address is not safe", line: Self.words(error))
        }
    }

    /// It is the right team: only now the word of the code is sent.
    func askToBeLetIn() async {
        guard let scanned, !busy else { return }
        (busy, problem) = (true, nil)
        defer { busy = false }
        do {
            let knock = try await accounts.knock(scanned.code, key: scanned.key)
            self.knock = knock
            path.append(.number(knock.number))
        } catch let ended as Knock.Ended {
            // the computer closes a code itself when it shows the next one
            over(ended == .cancelled ? .expired : ended)
        } catch { problem = AppModel.words(error) }
    }

    /// While the number is on the screen.
    func waitForTheYes() async {
        guard let knock else { return }
        do {
            try await take(accounts.letIn(knock))
        } catch is CancellationError {
        } catch let ended as Knock.Ended { over(ended) } catch {
            card = Card(title: "That did not work", line: AppModel.words(error))
            path = [.scan]
        }
    }

    private func over(_ why: Knock.Ended) {
        (scanned, knock) = (nil, nil)
        card = switch why {
        case .expired: Card(title: "That code is too old", line: "Make a new one on your computer, then scan it.")
        case .wrongNumber: Card(title: "That was not the number", line: "Nobody was let in. Make a new code on your computer, then scan it.")
        case .secondPhone: Card(title: "Another phone scanned that code", line: "Nobody was let in. Make a new code on your computer, then scan it.")
        case .cancelled: Card(title: "The code was closed", line: "It was closed on your computer. Make a new one, then scan it.")
        }
        path = [.scan]
    }

    // MARK: - by hand

    func byHand(cameraRefused: Bool = false) {
        (problem, card) = (cameraRefused ? "Vyre can't use the camera. Type the address instead." : nil, nil)
        mayAllowCamera = cameraRefused
        path = [.address]
    }

    func lookUp() async {
        guard !busy else { return }
        if address.contains("#box=") || address.contains("&box=") { return problem = Self.words(.relay) }
        guard let place = ServerAddress(address) else {
            return problem = address.trimmed.lowercased().hasPrefix("http://") ? Self.words(.notSafe) : "That is not an address."
        }
        (busy, problem) = (true, nil)
        defer { busy = false }
        do {
            let team = try await accounts.team(at: place)
            guard !team.unclaimed else { return problem = "Nobody has set this Vyre up yet. Do that on a computer first." }
            path.append(.company(team))
        } catch { problem = AppModel.words(error) }
    }

    func signIn(_ team: Team, username: String, password: String) async {
        await go { try await self.accounts.signIn(team.address, username: username, password: password) }
    }

    func confirm(_ challenge: Accounts.Challenge, code: String) async {
        await go { try await self.accounts.confirm(challenge, code: code) }
    }

    private func go(_ call: () async throws -> Accounts.Step) async {
        guard !busy else { return }
        (busy, problem) = (true, nil)
        defer { busy = false }
        do { try await take(call()) } catch { problem = AppModel.words(error) }
    }

    private func take(_ step: Accounts.Step) async {
        switch step {
        case .code(let challenge): path.append(.code(challenge))
        case .signedIn(let account): await done(account)
        }
    }

    private static func words(_ trouble: ScanCode.Trouble) -> String {
        switch trouble {
        case .relay: "Your team is reached through a phone address. Open it in Safari for now."
        case .notSafe: "It has to start with https, so nobody can read along."
        case .notVyre: "That is not a code from Vyre."
        }
    }
}
