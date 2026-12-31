import SwiftUI
import VyreKit

/// The files in a chat, newest first, from the messages that are on this phone; older ones on a press.
struct ChatFiles: View {
    @Environment(Here.self) private var here
    let threadId: String
    @State private var chat: Chat?
    @State private var looking = false

    var body: some View {
        let files = Self.files(chat)
        InsidePage(title: "Files") {
            ForEach(files) { file in
                FileTile(file: file).padding(.horizontal, 20).padding(.vertical, 6)
            }
            if files.isEmpty, let chat, chat.fresh { InsideNote(chat.hasOlder ? "No files in the newest messages." : "No files in this chat yet.") }
            if chat == nil || (files.isEmpty && chat?.fresh == false) { InsideNote("Loading") }
            if chat?.hasOlder == true {
                Button(looking ? "Looking" : "Look further back") { older() }.buttonStyle(Quiet()).font(.subheadline.weight(.semibold))
                    .disabled(looking).padding(.horizontal, 22)
            }
        }
        .task { for await next in await here.session.chat(threadId) { chat = next } }
    }

    static func files(_ chat: Chat?) -> [Made] {
        var seen = Set<String>()
        return (chat?.rows ?? []).reversed().flatMap { row -> [Made] in
            if case .saved(let message) = row { message.files } else { [] }
        }.filter { seen.insert($0.id).inserted }
    }

    private func older() {
        looking = true
        Task {
            // a few pages at once: files are rare in most of them
            for _ in 0..<4 where chat?.hasOlder == true { try? await here.session.older(threadId) }
            looking = false
        }
    }
}
