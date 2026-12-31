import Observation
import SwiftUI
import VyreKit

/// One terminal: what is on its screen, and this person's keys while they hold the keyboard. Nothing of it is written to the phone.
@MainActor @Observable
final class Typist {
    let id: String
    @ObservationIgnored private let session: Session
    private(set) var screen: JSON = .null
    private(set) var trouble: String?
    private(set) var holds = false
    /// The next letter goes with the control key.
    var control = false
    @ObservationIgnored private var lease = ""
    @ObservationIgnored private var next = 0
    @ObservationIgnored private var waiting: [JSON] = []
    @ObservationIgnored private var sending = false

    init(id: String, session: Session) { (self.id, self.session) = (id, session) }

    /// Reads along for as long as the page is there.
    func watch() async {
        while !Task.isCancelled {
            if !sending { await look() }
            try? await Task.sleep(for: .milliseconds(holds ? 500 : 900))
        }
    }

    private func look() async {
        do {
            let seen = try await session.ask("terminal.capture", ["terminalId": .string(id), "lines": 400])
            if !sending, seen != screen { screen = seen }
            trouble = nil
        } catch is CancellationError {
        } catch { trouble = AppModel.words(error) }
    }

    func take() async throws {
        let given = try await session.ask("terminal.take_over", ["terminalId": .string(id)])
        (lease, next) = (given["lease"].text, given["nextSeq"].count)
        (waiting, holds, control) = ([], true, false)
        await session.lookAgain("terminal.list")
    }

    func giveBack() async {
        guard holds else { return }
        (holds, waiting) = (false, [])
        _ = try? await session.ask("terminal.give_back", ["terminalId": .string(id)])
        await session.lookAgain("terminal.list")
    }

    // MARK: - keys

    func type(_ words: String) {
        guard holds else { return }
        if control, let letter = words.lowercased().first, letter.isASCII, letter.isLetter || letter.isNumber {
            control = false
            return press("C-\(letter)")
        }
        if words == "\n" { return press("Enter") }
        // letters typed in a row go as one
        if case .string(let before)? = waiting.last?["text"] { waiting[waiting.count - 1] = ["text": .string(before + words)] } else { waiting.append(["text": .string(words)]) }
        send()
    }

    func press(_ key: String) {
        guard holds else { return }
        waiting.append(["key": .string(key)])
        send()
    }

    /// One after the other, in the order they were pressed. Keys that were not taken are not pressed later on their own.
    private func send() {
        guard !sending, !waiting.isEmpty else { return }
        sending = true
        Task {
            while holds, !waiting.isEmpty {
                let keys = Array(waiting.prefix(40))
                waiting.removeFirst(keys.count)
                do {
                    let done = try await session.ask("terminal.keys", [
                        "terminalId": .string(id), "keys": .array(keys), "lease": .string(lease), "seq": .number(Double(next)), "capture": true,
                        "idempotencyKey": .string("phone:" + UUID().uuidString),
                    ])
                    next += 1
                    if done["screen"] != .null { screen = done["screen"] }
                } catch {
                    trouble = AppModel.words(error)
                    await giveBack()
                }
            }
            sending = false
        }
    }
}
