import Observation
import SwiftUI
import VyreKit

/// One question to the server that a page shows: at once what the phone has, then what is new.
@MainActor @Observable
final class Answer {
    let capability: String
    let input: JSON
    private(set) var look = Look()

    nonisolated init(_ capability: String, _ input: JSON = [:]) {
        (self.capability, self.input) = (capability, input)
    }

    var json: JSON { look.answer ?? .null }
    var known: Bool { look.answer != nil }

    func follow(_ session: Session) async {
        for await next in await session.look(capability, input) { look = next }
    }
}

extension View {
    /// Keeps these answers right while the view is on the screen. `every` also asks again after so many seconds, for what changes without a word from the server.
    func follows(_ session: Session, _ answers: Answer..., every seconds: Double? = nil) -> some View {
        task {
            await withTaskGroup(of: Void.self) { group in
                for answer in answers {
                    group.addTask { await answer.follow(session) }
                    if let seconds {
                        group.addTask {
                            while !Task.isCancelled {
                                try? await Task.sleep(for: .seconds(seconds))
                                await session.lookAgain(answer.capability)
                            }
                        }
                    }
                }
            }
        }
    }
}

/// Said where nothing can be shown yet: it loads, there is nothing, or it did not come. Never an empty place without words.
struct Calm: View {
    let answer: Answer
    let empty: String
    @State private var slow = false

    var body: some View {
        Group {
            switch (answer.known, answer.look.failed) {
            case (false, .noLine): NotHere()
            case (false, .refused(let words)): Text(words)
            case (false, nil): Text("Loading").opacity(slow ? 1 : 0)
            case (true, _): Text(empty)
            }
        }
        .font(.subheadline).foregroundStyle(Theme.ink3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 22).padding(.vertical, 10)
        .task {
            // an answer that comes at once needs no word before it
            try? await Task.sleep(for: .seconds(0.6))
            slow = true
        }
    }
}
