import SwiftUI
import VyreKit

/// What can be done with a chat as a whole.
struct ChatMenu: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let row: ChatRow
    @State private var thread: Answer
    @State private var mutes = Answer("notifications.mute.list")
    @State private var naming = false
    @State private var name = ""
    @State private var going = false

    init(row: ChatRow) {
        self.row = row
        _thread = State(initialValue: Answer("threads.get", ["threadId": .string(row.threadId)]))
    }

    var body: some View {
        let facts = thread.json["thread"]
        let muted = mutes.json["mutes"].list.contains { $0["target"] == target }
        // with somebody else in it the chat is theirs too: it is left, not deleted
        let shared = facts["members"].list.filter { $0["kind"].text == "person" }.count > 1
        Menu {
            // a chat with one person has that person's name
            if row.person(here.account.personId) == nil {
                Button("Rename", systemImage: "pencil") {
                    name = hasRealTitle(row.title) ? row.title : ""
                    naming = true
                }
            }
            if muted {
                Button("Stop muting", systemImage: "bell") { mute(nil) }
            } else {
                Menu("Mute", systemImage: "bell.slash") {
                    Button("For an hour") { mute(60) }
                    Button("For a day") { mute(24 * 60) }
                    Button("For a week") { mute(7 * 24 * 60) }
                }
            }
            Button("Archive", systemImage: "archivebox") {
                act("threads.archive", [:], "Archived", back: "threads.unarchive", out: true)
            }
            Divider()
            Button(shared ? "Leave chat" : "Delete chat", systemImage: shared ? "rectangle.portrait.and.arrow.right" : "trash", role: .destructive) { going = true }
        } label: {
            Label("More", systemImage: "ellipsis").labelStyle(.iconOnly)
        }
        .disabled(!thread.known || Opening.isPlace(row.threadId))
        .follows(here.session, thread, mutes)
        .alert("Name of the chat", isPresented: $naming) {
            TextField("Name", text: $name)
            Button("Cancel", role: .cancel) {}
            Button("Save") {
                let new = name.trimmed
                if !new.isEmpty, new != row.title { act("threads.update", ["title": .string(new)], nil) }
            }
        }
        .confirmationDialog(shared ? "Leave this chat?" : "Delete this chat?", isPresented: $going, titleVisibility: .visible) {
            Button(shared ? "Leave chat" : "Delete chat", role: .destructive) {
                if shared {
                    act("threads.leave", [:], "You left the chat", out: true)
                } else {
                    act("threads.delete", [:], "Deleted", back: "threads.restore", out: true)
                }
            }
        } message: {
            Text(shared ? "The others keep it. Somebody has to add you to read it again." : "What an agent still does in it stops.")
        }
    }

    private var target: JSON { ["kind": "thread", "id": .string(row.threadId)] }

    private func mute(_ minutes: Int?) {
        Task {
            do {
                if let minutes {
                    try await here.session.ask("notifications.mute.set", ["target": target, "minutes": .number(Double(minutes))])
                } else {
                    try await here.session.ask("notifications.mute.clear", ["target": target])
                }
                await here.session.lookAgain("notifications.mute.list")
                here.toast = Toast(words: minutes == nil ? "Its answers reach you again" : "Muted. Its answers stay quiet.")
            } catch { model.said = AppModel.words(error) }
        }
    }

    private func act(_ capability: String, _ more: [String: JSON], _ words: String?, back: String? = nil, out: Bool = false) {
        let id = row.threadId
        Task {
            do {
                try await here.session.ask(capability, .object(more.merging(["threadId": .string(id)]) { one, _ in one }))
                await here.session.lookAgain("threads.get", "chat.recent")
                if out, case .chat = here.path.last { here.path.removeLast() }
                guard let words else { return }
                var toast = Toast(words: words)
                if let back { toast.undo = { undo(back) } }
                here.toast = toast
            } catch { model.said = AppModel.words(error) }
        }
    }

    private func undo(_ capability: String) {
        Task {
            do {
                try await here.session.ask(capability, ["threadId": .string(row.threadId)])
                await here.session.lookAgain("threads.get", "chat.recent")
            } catch { model.said = AppModel.words(error) }
        }
    }
}
