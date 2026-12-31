import SwiftUI
import VyreKit

/// A waiting question read from anywhere: the same sheet as in its chat.
struct AskPlace: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let id: String
    /// Held as it was opened: a yes is only for the words that were read.
    @State private var ask: Ask?
    @State private var notDone: String?

    var body: some View {
        Group {
            if let ask {
                AskSheet(asker: asker(ask), ask: ask, card: ask.card { model.names[$0] }) { allow in
                    if let words = await Asks.answer(ask, allow: allow, here.session) { model.said = words }
                }
            } else {
                ContentUnavailableView("This was answered already", systemImage: "checkmark.circle")
                    .presentationDetents([.medium])
            }
        }
        .onAppear { ask = here.asks.first { $0["id"].text == id }.flatMap(Ask.init) }
    }

    private func asker(_ ask: Ask) -> String {
        let task = here.asks.first { $0["id"].text == ask.id }
        guard let agent = task.flatMap({ model.row($0.askChat) })?.agents.first else { return "Needs your yes" }
        return "\(model.name(Party(kind: "agent", id: agent))) asks"
    }
}

enum Asks {
    /// Sends the yes or no, with the mark of what was read. Gives back the server's words when it did not take it.
    static func answer(_ ask: Ask, allow: Bool, _ session: Session) async -> String? {
        struct Act: Encodable, Sendable {
            var taskId: String
            var action: String
            var note: String?
            var digest: String?
        }
        var words: String?
        do {
            let _: JSON = try await session.call(
                "tasks.act",
                Act(taskId: ask.id, action: allow ? "approve" : "reject", note: allow ? nil : "Not allowed.", digest: ask.digest))
        } catch {
            words = await AppModel.words(error)
        }
        await session.lookAgain("tasks.needs_you")
        return words
    }
}
